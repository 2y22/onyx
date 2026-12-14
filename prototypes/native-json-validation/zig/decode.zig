// PROTOTYPE — throwaway. Zig port of ../rust/src/decode.rs: the identical fused
// JSON parse + validation algorithm and the identical raw Node-API boundary.
const std = @import("std");

const OK: i32 = 0;
const CONTRACT: i32 = 1;
const INVALID: i32 = 2;
const DEEP: i32 = 3;
const OVERFLOW: i32 = 4;

const MAX_DEPTH: u32 = 64;
const REC: usize = 19;

const F_EMAIL: i32 = 0;
const F_AGE: i32 = 1;
const F_FIRST: i32 = 2;
const F_ADDRESS: i32 = 3;
const F_TAGS: i32 = 4;
const F_PASSWORD: i32 = 5;
const F_CITY: i32 = 6;
const F_POSTAL: i32 = 7;
const F_USERS: i32 = 8;

const E_REQUIRED: i32 = 0;
const E_NULL: i32 = 1;
const E_TYPE: i32 = 2;
const E_UNKNOWN: i32 = 3;
const E_SMALL: i32 = 4;
const E_LARGE: i32 = 5;
const E_PATTERN: i32 = 6;
const E_EMAIL: i32 = 7;
const E_DUP: i32 = 8;

const S_FIELD: i32 = 0;
const S_INDEX: i32 = 1;
const S_NAME: i32 = 2;

const Err = error{ Syntax, OutOfMemory };

const Str = struct { s: i32, e: i32, esc: bool, cps: u32, start: usize, end: usize };
const Span = struct { a: usize, b: usize, buf: bool };

const gpa = std.heap.c_allocator;

const Scratch = struct {
    errs: std.ArrayList(i32) = .empty,
    nerr: usize = 0,
    path: std.ArrayList(i32) = .empty,
    dec: std.ArrayList(u8) = .empty,
    tagbuf: std.ArrayList(u8) = .empty,
    tagspans: std.ArrayList(Span) = .empty,
    stack: std.ArrayList(u8) = .empty,
};

threadlocal var scratch: Scratch = .{};

const P = struct {
    b: []const u8,
    p: usize = 0,
    u: i32 = 0,
    deep: bool = false,
    tape: []i32,
    t: usize = 2,
    overflow: bool = false,
    x: *Scratch,

    inline fn peek(s: *P) u8 {
        return if (s.p < s.b.len) s.b[s.p] else 0;
    }
    inline fn adv(s: *P, n: usize) void {
        s.p += n;
        s.u += @intCast(n);
    }
    inline fn ws(s: *P) void {
        while (s.p < s.b.len) : (s.adv(1)) {
            switch (s.b[s.p]) {
                ' ', '\t', '\n', '\r' => {},
                else => break,
            }
        }
    }
    inline fn expect(s: *P, c: u8) Err!void {
        if (s.peek() != c) return error.Syntax;
        s.adv(1);
    }
    inline fn put(s: *P, i: usize, v: i32) void {
        if (i < s.tape.len) s.tape[i] = v else s.overflow = true;
    }
    fn alloc(s: *P, n: usize) usize {
        const i = s.t;
        s.t += n;
        if (s.t > s.tape.len) s.overflow = true;
        return i;
    }
    fn putStr(s: *P, i: usize, st: Str) void {
        s.put(i, st.s);
        s.put(i + 1, st.e);
        s.put(i + 2, @intFromBool(st.esc));
    }

    // ---- errors ----
    fn err(s: *P, code: i32) Err!void {
        const nseg: i32 = @intCast(s.x.path.items.len / 4);
        try s.x.errs.appendSlice(gpa, &.{ 1, code, nseg });
        try s.x.errs.appendSlice(gpa, s.x.path.items);
        s.x.nerr += 1;
    }
    fn errAt(s: *P, seg: [4]i32, code: i32) Err!void {
        try s.push(seg);
        try s.err(code);
        s.pop();
    }
    fn kill(s: *P, from: usize, to: usize) void {
        var i = from;
        const e = s.x.errs.items;
        while (i < to) {
            if (e[i] == 1) {
                e[i] = 0;
                s.x.nerr -= 1;
            }
            i += 3 + @as(usize, @intCast(e[i + 2])) * 4;
        }
    }
    fn push(s: *P, seg: [4]i32) Err!void {
        try s.x.path.appendSlice(gpa, &seg);
    }
    fn pop(s: *P) void {
        s.x.path.items.len -= 4;
    }
    fn writeErrors(s: *P) i32 {
        var o: usize = 0;
        s.put(o, @intCast(s.x.nerr));
        o += 1;
        var i: usize = 0;
        const e = s.x.errs.items;
        while (i < e.len) {
            const len = 3 + @as(usize, @intCast(e[i + 2])) * 4;
            if (e[i] == 1) {
                for (1..len) |k| {
                    s.put(o, e[i + k]);
                    o += 1;
                }
            }
            i += len;
        }
        return if (s.overflow) OVERFLOW else CONTRACT;
    }

    // ---- lexical ----
    fn string(s: *P) Err!Str {
        s.adv(1);
        const st = s.u;
        const start = s.p;
        var cps: u32 = 0;
        var esc = false;
        const b = s.b;
        while (true) {
            while (s.p < b.len) {
                const c = b[s.p];
                if (c < 0x20 or c == '"' or c == '\\' or c >= 0x80) break;
                s.adv(1);
                cps += 1;
            }
            if (s.p >= b.len) return error.Syntax;
            const c = b[s.p];
            if (c == '"') {
                const r = Str{ .s = st, .e = s.u, .esc = esc, .cps = cps, .start = start, .end = s.p };
                s.adv(1);
                return r;
            } else if (c == '\\') {
                esc = true;
                if (s.p + 1 >= b.len) return error.Syntax;
                switch (b[s.p + 1]) {
                    '"', '\\', '/', 'b', 'f', 'n', 'r', 't' => {
                        s.adv(2);
                        cps += 1;
                    },
                    'u' => {
                        const h = try hex4(b, s.p + 2);
                        s.adv(6);
                        cps += 1;
                        if (h >= 0xD800 and h < 0xDC00 and s.p + 1 < b.len and b[s.p] == '\\' and b[s.p + 1] == 'u') {
                            if (hex4(b, s.p + 2)) |l| {
                                if (l >= 0xDC00 and l < 0xE000) s.adv(6);
                            } else |_| {}
                        }
                    },
                    else => return error.Syntax,
                }
            } else if (c < 0x20) {
                return error.Syntax;
            } else {
                const n = try utf8Len(b, s.p);
                s.p += n;
                s.u += if (n == 4) 2 else 1;
                cps += 1;
            }
        }
    }

    fn content(s: *P, st: Str) Err![]const u8 {
        if (!st.esc) return s.b[st.start..st.end];
        s.x.dec.clearRetainingCapacity();
        try unescape(s.b[st.start..st.end], &s.x.dec);
        return s.x.dec.items;
    }

    fn number(s: *P) Err![2]usize {
        const b = s.b;
        const start = s.p;
        var p = s.p;
        if (p < b.len and b[p] == '-') p += 1;
        if (p >= b.len) return error.Syntax;
        if (b[p] == '0') {
            p += 1;
        } else if (isDigit(b[p])) {
            while (p < b.len and isDigit(b[p])) p += 1;
        } else return error.Syntax;
        if (p < b.len and b[p] == '.') {
            p += 1;
            const d = p;
            while (p < b.len and isDigit(b[p])) p += 1;
            if (p == d) return error.Syntax;
        }
        if (p < b.len and (b[p] == 'e' or b[p] == 'E')) {
            p += 1;
            if (p < b.len and (b[p] == '+' or b[p] == '-')) p += 1;
            const d = p;
            while (p < b.len and isDigit(b[p])) p += 1;
            if (p == d) return error.Syntax;
        }
        s.adv(p - start);
        return .{ start, p };
    }

    fn literal(s: *P, lit: []const u8) Err!void {
        if (s.b.len - s.p < lit.len or !std.mem.eql(u8, s.b[s.p .. s.p + lit.len], lit)) return error.Syntax;
        s.adv(lit.len);
    }

    fn scalar(s: *P) Err!void {
        switch (s.peek()) {
            '"' => _ = try s.string(),
            't' => try s.literal("true"),
            'f' => try s.literal("false"),
            'n' => try s.literal("null"),
            '-', '0'...'9' => _ = try s.number(),
            else => return error.Syntax,
        }
    }

    fn key(s: *P) Err!void {
        if (s.peek() != '"') return error.Syntax;
        _ = try s.string();
        s.ws();
        try s.expect(':');
        s.ws();
    }

    fn skip(s: *P, depth: u32) Err!void {
        const c0 = s.peek();
        if (c0 != '{' and c0 != '[') return s.scalar();
        const base = s.x.stack.items.len;
        var d = depth;
        outer: while (true) {
            const c = s.peek();
            if (c == '{' or c == '[') {
                if (d > MAX_DEPTH) s.deep = true;
                try s.x.stack.append(gpa, c);
                s.adv(1);
                s.ws();
                const close: u8 = if (c == '{') '}' else ']';
                if (s.peek() == close) {
                    s.adv(1);
                    s.x.stack.items.len -= 1;
                } else {
                    if (c == '{') try s.key();
                    d += 1;
                    continue;
                }
            } else {
                try s.scalar();
            }
            while (true) {
                if (s.x.stack.items.len == base) return;
                s.ws();
                const top = s.x.stack.items[s.x.stack.items.len - 1];
                const close: u8 = if (top == '{') '}' else ']';
                const n = s.peek();
                if (n == ',') {
                    s.adv(1);
                    s.ws();
                    if (top == '{') try s.key();
                    continue :outer;
                } else if (n == close) {
                    s.adv(1);
                    s.x.stack.items.len -= 1;
                    d -= 1;
                } else return error.Syntax;
            }
        }
    }

    fn wrong(s: *P, depth: u32) Err!void {
        if (s.peek() == 'n') {
            try s.literal("null");
            try s.err(E_NULL);
        } else {
            try s.skip(depth);
            try s.err(E_TYPE);
        }
    }

    // ---- contract-specific ----
    fn root(s: *P, import: bool) Err!void {
        s.ws();
        if (s.peek() == '{') {
            if (import) {
                try s.importObj();
            } else {
                s.put(0, 1);
                const rec = s.alloc(REC);
                s.put(1, @intCast(rec));
                try s.userObj(1, rec);
            }
        } else try s.wrong(1);
        s.ws();
        if (s.p != s.b.len) return error.Syntax;
    }

    /// Calls `ctx.field(s, idx)` for declared keys; returns the bitmask seen.
    fn members(s: *P, depth: u32, comptime keys: []const []const u8, comptime ids: []const i32, ctx: anytype) Err!u32 {
        try s.expect('{');
        if (depth > MAX_DEPTH) s.deep = true;
        var seen: u32 = 0;
        var ranges: [8][2]usize = undefined;
        s.ws();
        if (s.peek() == '}') {
            s.adv(1);
            return seen;
        }
        while (true) {
            if (s.peek() != '"') return error.Syntax;
            const k = try s.string();
            var idx: usize = std.math.maxInt(usize);
            const kb = try s.content(k);
            inline for (keys, 0..) |kk, i| {
                if (idx == std.math.maxInt(usize) and std.mem.eql(u8, kb, kk)) idx = i;
            }
            s.ws();
            try s.expect(':');
            s.ws();
            if (idx != std.math.maxInt(usize)) {
                const bit = @as(u32, 1) << @intCast(idx);
                if (seen & bit != 0) s.kill(ranges[idx][0], ranges[idx][1]);
                seen |= bit;
                const from = s.x.errs.items.len;
                try s.push(.{ S_FIELD, ids[idx], 0, 0 });
                try ctx.field(s, idx);
                s.pop();
                ranges[idx] = .{ from, s.x.errs.items.len };
            } else {
                try s.skip(depth + 1);
                try s.errAt(.{ S_NAME, k.s, k.e, @intFromBool(k.esc) }, E_UNKNOWN);
            }
            s.ws();
            switch (s.peek()) {
                ',' => {
                    s.adv(1);
                    s.ws();
                },
                '}' => {
                    s.adv(1);
                    return seen;
                },
                else => return error.Syntax,
            }
        }
    }

    fn stringField(s: *P, depth: u32, slot: usize, min: u32, max: u32) Err!?Str {
        if (s.peek() != '"') {
            try s.wrong(depth);
            return null;
        }
        const st = try s.string();
        s.putStr(slot, st);
        if (st.cps < min) try s.err(E_SMALL) else if (st.cps > max) try s.err(E_LARGE);
        return st;
    }

    fn userObj(s: *P, depth: u32, rec: usize) Err!void {
        const keys = [_][]const u8{ "email", "age", "first_name", "address", "tags", "password" };
        const ids = [_]i32{ F_EMAIL, F_AGE, F_FIRST, F_ADDRESS, F_TAGS, F_PASSWORD };
        s.put(rec + 17, -1);
        const Ctx = struct {
            depth: u32,
            rec: usize,
            fn field(c: @This(), p: *P, i: usize) Err!void {
                const d = c.depth + 1;
                switch (i) {
                    0 => if (try p.stringField(d, c.rec + 1, 0, 254)) |st| {
                        if (!isEmail(try p.content(st))) try p.err(E_EMAIL);
                    },
                    1 => try p.age(d, c.rec + 4),
                    2 => _ = try p.stringField(d, c.rec + 5, 1, 100),
                    3 => if (p.peek() == '{') try p.addressObj(d, c.rec) else try p.wrong(d),
                    4 => try p.tags(d, c.rec),
                    else => _ = try p.stringField(d, c.rec + 14, 12, std.math.maxInt(u32)),
                }
            }
        };
        const seen = try s.members(depth, &keys, &ids, Ctx{ .depth = depth, .rec = rec });
        for (0..6) |i| {
            if (i != 4 and seen & (@as(u32, 1) << @intCast(i)) == 0) try s.errAt(.{ S_FIELD, ids[i], 0, 0 }, E_REQUIRED);
        }
    }

    fn addressObj(s: *P, depth: u32, rec: usize) Err!void {
        const keys = [_][]const u8{ "city", "postal_code" };
        const ids = [_]i32{ F_CITY, F_POSTAL };
        const Ctx = struct {
            depth: u32,
            rec: usize,
            fn field(c: @This(), p: *P, i: usize) Err!void {
                if (i == 0) {
                    _ = try p.stringField(c.depth + 1, c.rec + 8, 2, 100);
                } else if (try p.stringField(c.depth + 1, c.rec + 11, 0, std.math.maxInt(u32))) |st| {
                    const v = try p.content(st);
                    var ok = v.len == 5;
                    if (ok) for (v) |ch| {
                        if (!isDigit(ch)) ok = false;
                    };
                    if (!ok) try p.err(E_PATTERN);
                }
            }
        };
        const seen = try s.members(depth, &keys, &ids, Ctx{ .depth = depth, .rec = rec });
        for (0..2) |i| {
            if (seen & (@as(u32, 1) << @intCast(i)) == 0) try s.errAt(.{ S_FIELD, ids[i], 0, 0 }, E_REQUIRED);
        }
    }

    fn age(s: *P, depth: u32, slot: usize) Err!void {
        const c = s.peek();
        if (c != '-' and !isDigit(c)) return s.wrong(depth);
        const r = try s.number();
        const sl = s.b[r[0]..r[1]];
        var small = sl.len <= 3;
        if (small) for (sl) |ch| {
            if (!isDigit(ch)) small = false;
        };
        var v: f64 = undefined;
        if (small) {
            var n: u32 = 0;
            for (sl) |ch| n = n * 10 + (ch - '0');
            v = @floatFromInt(n);
        } else {
            v = std.fmt.parseFloat(f64, sl) catch return error.Syntax;
        }
        if (!std.math.isFinite(v) or @trunc(v) != v) {
            try s.err(E_TYPE);
        } else if (v < 18.0) {
            try s.err(E_SMALL);
        } else if (v > 120.0) {
            try s.err(E_LARGE);
        } else s.put(slot, @intFromFloat(v));
    }

    fn tags(s: *P, depth: u32, rec: usize) Err!void {
        if (s.peek() != '[') return s.wrong(depth);
        s.adv(1);
        const from = s.x.errs.items.len;
        s.x.tagbuf.clearRetainingCapacity();
        s.x.tagspans.clearRetainingCapacity();
        const off = s.t;
        var n: usize = 0;
        s.ws();
        if (s.peek() == ']') {
            s.adv(1);
        } else while (true) {
            if (n < 10) {
                try s.push(.{ S_INDEX, @intCast(n), 0, 0 });
                if (s.peek() == '"') {
                    const st = try s.string();
                    const slot = s.alloc(3);
                    s.putStr(slot, st);
                    if (st.cps < 1) try s.err(E_SMALL) else if (st.cps > 32) try s.err(E_LARGE);
                    var span: Span = undefined;
                    if (st.esc) {
                        const a = s.x.tagbuf.items.len;
                        try unescape(s.b[st.start..st.end], &s.x.tagbuf);
                        span = .{ .a = a, .b = s.x.tagbuf.items.len, .buf = true };
                    } else span = .{ .a = st.start, .b = st.end, .buf = false };
                    const cur = sliceOf(s.b, s.x.tagbuf.items, span);
                    var dup = false;
                    for (s.x.tagspans.items) |o| {
                        if (std.mem.eql(u8, sliceOf(s.b, s.x.tagbuf.items, o), cur)) {
                            dup = true;
                            break;
                        }
                    }
                    try s.x.tagspans.append(gpa, span);
                    if (dup) try s.err(E_DUP);
                } else {
                    _ = s.alloc(3);
                    try s.wrong(depth + 1);
                }
                s.pop();
            } else try s.skip(depth + 1);
            n += 1;
            s.ws();
            switch (s.peek()) {
                ',' => {
                    s.adv(1);
                    s.ws();
                },
                ']' => {
                    s.adv(1);
                    break;
                },
                else => return error.Syntax,
            }
        }
        if (n > 10) {
            s.kill(from, s.x.errs.items.len);
            try s.err(E_LARGE);
        }
        s.put(rec + 17, @intCast(n));
        s.put(rec + 18, @intCast(off));
    }

    fn importObj(s: *P) Err!void {
        const keys = [_][]const u8{"users"};
        const ids = [_]i32{F_USERS};
        const Ctx = struct {
            fn field(_: @This(), p: *P, _: usize) Err!void {
                if (p.peek() != '[') return p.wrong(2);
                p.adv(1);
                const from = p.x.errs.items.len;
                var n: usize = 0;
                var prev: usize = 1;
                p.ws();
                if (p.peek() == ']') {
                    p.adv(1);
                } else while (true) {
                    if (n < 10000) {
                        try p.push(.{ S_INDEX, @intCast(n), 0, 0 });
                        if (p.peek() == '{') {
                            const rec = p.alloc(REC);
                            p.put(prev, @intCast(rec));
                            prev = rec;
                            try p.userObj(3, rec);
                        } else try p.wrong(3);
                        p.pop();
                    } else try p.skip(3);
                    n += 1;
                    p.ws();
                    switch (p.peek()) {
                        ',' => {
                            p.adv(1);
                            p.ws();
                        },
                        ']' => {
                            p.adv(1);
                            break;
                        },
                        else => return error.Syntax,
                    }
                }
                if (n < 1) {
                    try p.err(E_SMALL);
                } else if (n > 10000) {
                    p.kill(from, p.x.errs.items.len);
                    try p.err(E_LARGE);
                }
                p.put(0, @intCast(n));
            }
        };
        const seen = try s.members(1, &keys, &ids, Ctx{});
        if (seen & 1 == 0) try s.errAt(.{ S_FIELD, F_USERS, 0, 0 }, E_REQUIRED);
    }
};

inline fn isDigit(c: u8) bool {
    return c >= '0' and c <= '9';
}

fn sliceOf(b: []const u8, buf: []const u8, sp: Span) []const u8 {
    return if (sp.buf) buf[sp.a..sp.b] else b[sp.a..sp.b];
}

fn hex4(b: []const u8, p: usize) Err!u32 {
    if (p + 4 > b.len) return error.Syntax;
    var v: u32 = 0;
    for (b[p .. p + 4]) |c| {
        const d: u32 = switch (c) {
            '0'...'9' => c - '0',
            'a'...'f' => c - 'a' + 10,
            'A'...'F' => c - 'A' + 10,
            else => return error.Syntax,
        };
        v = v * 16 + d;
    }
    return v;
}

fn utf8Len(b: []const u8, p: usize) Err!usize {
    const c = b[p];
    const cont = struct {
        fn f(bb: []const u8, pp: usize, i: usize) bool {
            return pp + i < bb.len and bb[pp + i] & 0xC0 == 0x80;
        }
    }.f;
    switch (c) {
        0xC2...0xDF => if (cont(b, p, 1)) return 2,
        0xE0 => if (cont(b, p, 1) and b[p + 1] >= 0xA0 and cont(b, p, 2)) return 3,
        0xE1...0xEC, 0xEE...0xEF => if (cont(b, p, 1) and cont(b, p, 2)) return 3,
        0xED => if (cont(b, p, 1) and b[p + 1] < 0xA0 and cont(b, p, 2)) return 3,
        0xF0 => if (cont(b, p, 1) and b[p + 1] >= 0x90 and cont(b, p, 2) and cont(b, p, 3)) return 4,
        0xF1...0xF3 => if (cont(b, p, 1) and cont(b, p, 2) and cont(b, p, 3)) return 4,
        0xF4 => if (cont(b, p, 1) and b[p + 1] < 0x90 and cont(b, p, 2) and cont(b, p, 3)) return 4,
        else => {},
    }
    return error.Syntax;
}

fn pushCp(out: *std.ArrayList(u8), c: u32) Err!void {
    if (c < 0x80) {
        try out.append(gpa, @intCast(c));
    } else if (c < 0x800) {
        try out.appendSlice(gpa, &.{ @intCast(0xC0 | (c >> 6)), @intCast(0x80 | (c & 0x3F)) });
    } else if (c < 0x10000) {
        try out.appendSlice(gpa, &.{ @intCast(0xE0 | (c >> 12)), @intCast(0x80 | ((c >> 6) & 0x3F)), @intCast(0x80 | (c & 0x3F)) });
    } else {
        try out.appendSlice(gpa, &.{ @intCast(0xF0 | (c >> 18)), @intCast(0x80 | ((c >> 12) & 0x3F)), @intCast(0x80 | ((c >> 6) & 0x3F)), @intCast(0x80 | (c & 0x3F)) });
    }
}

fn unescape(s: []const u8, out: *std.ArrayList(u8)) Err!void {
    var i: usize = 0;
    while (i < s.len) {
        const c = s[i];
        if (c != '\\') {
            try out.append(gpa, c);
            i += 1;
            continue;
        }
        const n = s[i + 1];
        i += 2;
        const v: u8 = switch (n) {
            'b' => 8,
            'f' => 12,
            'n' => 10,
            'r' => 13,
            't' => 9,
            'u' => {
                const h = hex4(s, i) catch unreachable;
                i += 4;
                if (h >= 0xD800 and h < 0xDC00 and i + 6 <= s.len and s[i] == '\\' and s[i + 1] == 'u') {
                    const l = hex4(s, i + 2) catch 0;
                    if (l >= 0xDC00 and l < 0xE000) {
                        i += 6;
                        try pushCp(out, 0x10000 + ((h - 0xD800) << 10) + (l - 0xDC00));
                        continue;
                    }
                }
                try pushCp(out, h);
                continue;
            },
            else => n,
        };
        try out.append(gpa, v);
    }
}

fn isEmail(s: []const u8) bool {
    const at = std.mem.indexOfScalar(u8, s, '@') orelse return false;
    if (at == 0) return false;
    for (s[0..at]) |c| if (c <= 0x20) return false;
    var labels: u32 = 0;
    var run: u32 = 0;
    for (s[at + 1 ..]) |c| {
        if (c == '.') {
            if (run == 0) return false;
            labels += 1;
            run = 0;
        } else if (c == '@' or c <= 0x20) {
            return false;
        } else run += 1;
    }
    return run > 0 and labels >= 1;
}

fn decode(bytes: []const u8, import: bool, tape: []i32) i32 {
    const x = &scratch;
    x.errs.clearRetainingCapacity();
    x.nerr = 0;
    x.path.clearRetainingCapacity();
    var st = P{ .b = bytes, .tape = tape, .x = x };
    if (bytes.len >= 3 and bytes[0] == 0xEF and bytes[1] == 0xBB and bytes[2] == 0xBF) st.p = 3;
    st.root(import) catch |e| return switch (e) {
        error.Syntax => INVALID,
        error.OutOfMemory => INVALID, // prototype: treat as failure
    };
    if (st.deep) return DEEP;
    if (st.x.nerr > 0) return st.writeErrors();
    if (st.overflow) return OVERFLOW;
    return OK;
}

// ---- raw Node-API boundary (hand-declared, mirrors ../rust/src/lib.rs) ----
const napi_env = ?*anyopaque;
const napi_value = ?*anyopaque;
const napi_callback_info = ?*anyopaque;
const napi_callback = *const fn (napi_env, napi_callback_info) callconv(.c) napi_value;

extern fn napi_get_cb_info(env: napi_env, info: napi_callback_info, argc: *usize, argv: [*]napi_value, this: ?*napi_value, data: ?*?*anyopaque) c_int;
extern fn napi_get_typedarray_info(env: napi_env, v: napi_value, ty: *c_int, len: *usize, data: *?*anyopaque, ab: ?*napi_value, off: *usize) c_int;
extern fn napi_get_value_int32(env: napi_env, v: napi_value, out: *i32) c_int;
extern fn napi_create_int32(env: napi_env, v: i32, out: *napi_value) c_int;
extern fn napi_create_function(env: napi_env, name: [*]const u8, len: usize, cb: napi_callback, data: ?*anyopaque, out: *napi_value) c_int;
extern fn napi_set_named_property(env: napi_env, obj: napi_value, name: [*:0]const u8, v: napi_value) c_int;

fn args(comptime N: usize, env: napi_env, info: napi_callback_info) [N]napi_value {
    var argc: usize = N;
    var argv: [N]napi_value = @splat(null);
    _ = napi_get_cb_info(env, info, &argc, &argv, null, null);
    return argv;
}
fn view(comptime T: type, env: napi_env, v: napi_value) []T {
    var ty: c_int = 0;
    var len: usize = 0;
    var data: ?*anyopaque = null;
    var off: usize = 0;
    _ = napi_get_typedarray_info(env, v, &ty, &len, &data, null, &off);
    const ptr = data orelse return &.{};
    return @as([*]T, @ptrCast(@alignCast(ptr)))[0..len];
}
fn int(env: napi_env, v: i32) napi_value {
    var out: napi_value = null;
    _ = napi_create_int32(env, v, &out);
    return out;
}

fn jsDecode(env: napi_env, info: napi_callback_info) callconv(.c) napi_value {
    const a = args(3, env, info);
    var mode: i32 = 0;
    _ = napi_get_value_int32(env, a[1], &mode);
    return int(env, decode(view(u8, env, a[0]), mode == 1, view(i32, env, a[2])));
}
fn jsEmpty(env: napi_env, _: napi_callback_info) callconv(.c) napi_value {
    return int(env, 0);
}
fn jsTouch(env: napi_env, info: napi_callback_info) callconv(.c) napi_value {
    const a = args(1, env, info);
    return int(env, @intCast(view(u8, env, a[0]).len));
}
fn jsCopy(env: napi_env, info: napi_callback_info) callconv(.c) napi_value {
    const a = args(2, env, info);
    const src = view(u8, env, a[0]);
    const dst = view(u8, env, a[1]);
    const n = @min(src.len, dst.len);
    @memcpy(dst[0..n], src[0..n]);
    return int(env, @intCast(n));
}

export fn napi_register_module_v1(env: napi_env, exports: napi_value) napi_value {
    const fns = .{ .{ "decode", &jsDecode }, .{ "empty", &jsEmpty }, .{ "touch", &jsTouch }, .{ "copy", &jsCopy } };
    inline for (fns) |f| {
        var v: napi_value = null;
        _ = napi_create_function(env, f[0].ptr, f[0].len, f[1], null, &v);
        _ = napi_set_named_property(env, exports, f[0], v);
    }
    return exports;
}
