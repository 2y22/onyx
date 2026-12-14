// PROTOTYPE — throwaway. Fused JSON parse + validation for the CreateUser /
// ImportUsers contracts in ts/contract.ts. One pass over UTF-8 bytes, no JS
// values created: valid input yields a tape of UTF-16 offsets that the TS glue
// turns into class instances; invalid input yields error records.
//
// The Zig port in ../zig/decode.zig implements the identical algorithm.

pub const OK: i32 = 0;
pub const CONTRACT: i32 = 1;
pub const INVALID: i32 = 2;
pub const DEEP: i32 = 3;
pub const OVERFLOW: i32 = 4;

const MAX_DEPTH: u32 = 64;
pub const REC: usize = 19;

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

// Path segment kinds; each segment is 4 i32s: [kind, a, b, c].
const S_FIELD: i32 = 0;
const S_INDEX: i32 = 1;
const S_NAME: i32 = 2;

struct Syntax;
type R<T> = Result<T, Syntax>;

#[derive(Clone, Copy)]
struct Str {
    s: i32,
    e: i32,
    esc: bool,
    cps: u32,
    start: usize,
    end: usize,
}

/// Reusable buffers, kept across calls to avoid per-request allocation.
#[derive(Default)]
pub struct Scratch {
    errs: Vec<i32>, // records: [alive, code, nseg, seg*4...]
    nerr: usize,
    path: Vec<i32>,
    dec: Vec<u8>,
    tagbuf: Vec<u8>,
    tagspans: Vec<(usize, usize, bool)>, // (start, end, in tagbuf)
    stack: Vec<u8>,
}

struct P<'a> {
    b: &'a [u8],
    p: usize,
    u: i32,
    deep: bool,
    tape: &'a mut [i32],
    t: usize,
    overflow: bool,
    x: &'a mut Scratch,
}

pub fn decode(bytes: &[u8], import: bool, tape: &mut [i32], x: &mut Scratch) -> i32 {
    x.errs.clear();
    x.nerr = 0;
    x.path.clear();
    let mut st = P { b: bytes, p: 0, u: 0, deep: false, tape, t: 2, overflow: false, x };
    if st.b.len() >= 3 && st.b[0] == 0xEF && st.b[1] == 0xBB && st.b[2] == 0xBF {
        st.p = 3; // TextDecoder strips a leading BOM; offsets are relative to the decoded text.
    }
    match st.root(import) {
        Err(_) => INVALID,
        Ok(()) => {
            if st.deep {
                DEEP
            } else if st.x.nerr > 0 {
                st.write_errors()
            } else if st.overflow {
                OVERFLOW
            } else {
                OK
            }
        }
    }
}

impl<'a> P<'a> {
    #[inline(always)]
    fn peek(&self) -> u8 {
        if self.p < self.b.len() { self.b[self.p] } else { 0 }
    }
    #[inline(always)]
    fn ws(&mut self) {
        while self.p < self.b.len() {
            match self.b[self.p] {
                b' ' | b'\t' | b'\n' | b'\r' => {
                    self.p += 1;
                    self.u += 1;
                }
                _ => break,
            }
        }
    }
    #[inline(always)]
    fn expect(&mut self, c: u8) -> R<()> {
        if self.peek() != c {
            return Err(Syntax);
        }
        self.p += 1;
        self.u += 1;
        Ok(())
    }
    #[inline(always)]
    fn put(&mut self, i: usize, v: i32) {
        if i < self.tape.len() { self.tape[i] = v } else { self.overflow = true }
    }
    fn alloc(&mut self, n: usize) -> usize {
        let i = self.t;
        self.t += n;
        if self.t > self.tape.len() {
            self.overflow = true;
        }
        i
    }
    fn put_str(&mut self, i: usize, s: &Str) {
        self.put(i, s.s);
        self.put(i + 1, s.e);
        self.put(i + 2, s.esc as i32);
    }

    // ---- errors ----
    fn err(&mut self, code: i32) {
        let nseg = self.x.path.len() / 4;
        self.x.errs.push(1);
        self.x.errs.push(code);
        self.x.errs.push(nseg as i32);
        let Scratch { errs, path, .. } = &mut *self.x;
        errs.extend_from_slice(path);
        self.x.nerr += 1;
    }
    fn err_at(&mut self, seg: [i32; 4], code: i32) {
        self.x.path.extend_from_slice(&seg);
        self.err(code);
        let n = self.x.path.len();
        self.x.path.truncate(n - 4);
    }
    /// Kill every live error recorded in errs[from..to].
    fn kill(&mut self, from: usize, to: usize) {
        let mut i = from;
        while i < to {
            if self.x.errs[i] == 1 {
                self.x.errs[i] = 0;
                self.x.nerr -= 1;
            }
            i += 3 + self.x.errs[i + 2] as usize * 4;
        }
    }
    fn push(&mut self, seg: [i32; 4]) {
        self.x.path.extend_from_slice(&seg);
    }
    fn pop(&mut self) {
        let n = self.x.path.len();
        self.x.path.truncate(n - 4);
    }
    fn write_errors(&mut self) -> i32 {
        let mut o = 0usize;
        let n = self.x.nerr as i32;
        self.put(o, n);
        o += 1;
        let mut i = 0;
        while i < self.x.errs.len() {
            let len = 3 + self.x.errs[i + 2] as usize * 4;
            if self.x.errs[i] == 1 {
                for k in 1..len {
                    let v = self.x.errs[i + k];
                    self.put(o, v);
                    o += 1;
                }
            }
            i += len;
        }
        if self.overflow { OVERFLOW } else { CONTRACT }
    }

    // ---- lexical ----
    fn string(&mut self) -> R<Str> {
        // at '"'
        self.p += 1;
        self.u += 1;
        let s = self.u;
        let start = self.p;
        let mut cps = 0u32;
        let mut esc = false;
        let b = self.b;
        loop {
            // ASCII fast path
            while self.p < b.len() {
                let c = b[self.p];
                if c < 0x20 || c == b'"' || c == b'\\' || c >= 0x80 {
                    break;
                }
                self.p += 1;
                self.u += 1;
                cps += 1;
            }
            if self.p >= b.len() {
                return Err(Syntax);
            }
            let c = b[self.p];
            if c == b'"' {
                let st = Str { s, e: self.u, esc, cps, start, end: self.p };
                self.p += 1;
                self.u += 1;
                return Ok(st);
            } else if c == b'\\' {
                esc = true;
                let n = *b.get(self.p + 1).ok_or(Syntax)?;
                match n {
                    b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => {
                        self.p += 2;
                        self.u += 2;
                        cps += 1;
                    }
                    b'u' => {
                        let h = hex4(b, self.p + 2)?;
                        self.p += 6;
                        self.u += 6;
                        cps += 1;
                        if (0xD800..0xDC00).contains(&h)
                            && b.get(self.p) == Some(&b'\\')
                            && b.get(self.p + 1) == Some(&b'u')
                        {
                            if let Ok(l) = hex4(b, self.p + 2) {
                                if (0xDC00..0xE000).contains(&l) {
                                    self.p += 6;
                                    self.u += 6;
                                }
                            }
                        }
                    }
                    _ => return Err(Syntax),
                }
            } else if c < 0x20 {
                return Err(Syntax);
            } else {
                let n = utf8_len(b, self.p)?;
                self.p += n;
                self.u += if n == 4 { 2 } else { 1 };
                cps += 1;
            }
        }
    }

    /// Content bytes (WTF-8) of a string; escaped strings decode into `dec`.
    fn content(&mut self, s: &Str) -> &[u8] {
        if !s.esc {
            return &self.b[s.start..s.end];
        }
        self.x.dec.clear();
        unescape(&self.b[s.start..s.end], &mut self.x.dec);
        &self.x.dec
    }

    fn number(&mut self) -> R<(usize, usize)> {
        let b = self.b;
        let start = self.p;
        let mut p = self.p;
        if p < b.len() && b[p] == b'-' {
            p += 1;
        }
        if p >= b.len() {
            return Err(Syntax);
        }
        if b[p] == b'0' {
            p += 1;
        } else if b[p].is_ascii_digit() {
            while p < b.len() && b[p].is_ascii_digit() {
                p += 1;
            }
        } else {
            return Err(Syntax);
        }
        if p < b.len() && b[p] == b'.' {
            p += 1;
            let d = p;
            while p < b.len() && b[p].is_ascii_digit() {
                p += 1;
            }
            if p == d {
                return Err(Syntax);
            }
        }
        if p < b.len() && (b[p] == b'e' || b[p] == b'E') {
            p += 1;
            if p < b.len() && (b[p] == b'+' || b[p] == b'-') {
                p += 1;
            }
            let d = p;
            while p < b.len() && b[p].is_ascii_digit() {
                p += 1;
            }
            if p == d {
                return Err(Syntax);
            }
        }
        self.u += (p - start) as i32;
        self.p = p;
        Ok((start, p))
    }

    fn literal(&mut self, lit: &[u8]) -> R<()> {
        if self.b.len() - self.p < lit.len() || &self.b[self.p..self.p + lit.len()] != lit {
            return Err(Syntax);
        }
        self.p += lit.len();
        self.u += lit.len() as i32;
        Ok(())
    }

    fn scalar(&mut self) -> R<()> {
        match self.peek() {
            b'"' => self.string().map(|_| ()),
            b't' => self.literal(b"true"),
            b'f' => self.literal(b"false"),
            b'n' => self.literal(b"null"),
            b'-' | b'0'..=b'9' => self.number().map(|_| ()),
            _ => Err(Syntax),
        }
    }

    /// Validate and discard any value. Iterative, so arbitrary nesting is safe;
    /// nesting past MAX_DEPTH only sets `deep`.
    fn skip(&mut self, depth: u32) -> R<()> {
        let c = self.peek();
        if c != b'{' && c != b'[' {
            return self.scalar();
        }
        let base = self.x.stack.len();
        let mut d = depth; // depth of the value about to be parsed
        loop {
            let c = self.peek();
            if c == b'{' || c == b'[' {
                if d > MAX_DEPTH {
                    self.deep = true;
                }
                self.x.stack.push(c);
                self.p += 1;
                self.u += 1;
                self.ws();
                let close = if c == b'{' { b'}' } else { b']' };
                if self.peek() == close {
                    self.p += 1;
                    self.u += 1;
                    self.x.stack.pop();
                } else {
                    if c == b'{' {
                        self.key()?;
                    }
                    d += 1;
                    continue;
                }
            } else {
                self.scalar()?;
            }
            // after a value: close finished containers or move to the next member
            loop {
                if self.x.stack.len() == base {
                    return Ok(());
                }
                self.ws();
                let top = *self.x.stack.last().unwrap();
                let close = if top == b'{' { b'}' } else { b']' };
                let n = self.peek();
                if n == b',' {
                    self.p += 1;
                    self.u += 1;
                    self.ws();
                    if top == b'{' {
                        self.key()?;
                    }
                    break;
                } else if n == close {
                    self.p += 1;
                    self.u += 1;
                    self.x.stack.pop();
                    d -= 1;
                } else {
                    return Err(Syntax);
                }
            }
        }
    }

    fn key(&mut self) -> R<()> {
        if self.peek() != b'"' {
            return Err(Syntax);
        }
        self.string()?;
        self.ws();
        self.expect(b':')?;
        self.ws();
        Ok(())
    }

    /// A value of the wrong type for a field: null, or anything else (skipped).
    fn wrong(&mut self, depth: u32) -> R<()> {
        if self.peek() == b'n' {
            self.literal(b"null")?;
            self.err(E_NULL);
        } else {
            self.skip(depth)?;
            self.err(E_TYPE);
        }
        Ok(())
    }

    // ---- contract-specific (what the compiler would generate) ----
    fn root(&mut self, import: bool) -> R<()> {
        self.ws();
        if self.peek() == b'{' {
            if import {
                self.import_obj()?;
            } else {
                self.put(0, 1);
                let rec = self.alloc(REC);
                self.put(1, rec as i32);
                self.user_obj(1, rec)?;
            }
        } else {
            self.wrong(1)?;
        }
        self.ws();
        if self.p != self.b.len() {
            return Err(Syntax);
        }
        Ok(())
    }

    /// Parse an object's members, dispatching declared keys to `field` and
    /// reporting unknown ones. Returns the bitmask of declared fields seen.
    fn members<F>(&mut self, depth: u32, keys: &[&[u8]], ids: &[i32], mut field: F) -> R<u32>
    where
        F: FnMut(&mut Self, usize) -> R<()>,
    {
        self.expect(b'{')?;
        if depth > MAX_DEPTH {
            self.deep = true;
        }
        let mut seen = 0u32;
        let mut ranges = [(0usize, 0usize); 8];
        self.ws();
        if self.peek() == b'}' {
            self.p += 1;
            self.u += 1;
            return Ok(seen);
        }
        loop {
            if self.peek() != b'"' {
                return Err(Syntax);
            }
            let k = self.string()?;
            let mut idx = usize::MAX;
            {
                let kb = self.content(&k);
                for (i, key) in keys.iter().enumerate() {
                    if kb == *key {
                        idx = i;
                        break;
                    }
                }
            }
            self.ws();
            self.expect(b':')?;
            self.ws();
            if idx != usize::MAX {
                if seen & (1 << idx) != 0 {
                    let (a, b) = ranges[idx];
                    self.kill(a, b); // duplicate key: last occurrence wins
                }
                seen |= 1 << idx;
                let from = self.x.errs.len();
                self.push([S_FIELD, ids[idx], 0, 0]);
                field(self, idx)?;
                self.pop();
                ranges[idx] = (from, self.x.errs.len());
            } else {
                self.skip(depth + 1)?;
                self.err_at([S_NAME, k.s, k.e, k.esc as i32], E_UNKNOWN);
            }
            self.ws();
            match self.peek() {
                b',' => {
                    self.p += 1;
                    self.u += 1;
                    self.ws();
                }
                b'}' => {
                    self.p += 1;
                    self.u += 1;
                    return Ok(seen);
                }
                _ => return Err(Syntax),
            }
        }
    }

    fn string_field(&mut self, depth: u32, slot: usize, min: u32, max: u32) -> R<Option<Str>> {
        if self.peek() != b'"' {
            self.wrong(depth)?;
            return Ok(None);
        }
        let s = self.string()?;
        self.put_str(slot, &s);
        if s.cps < min {
            self.err(E_SMALL);
        } else if s.cps > max {
            self.err(E_LARGE);
        }
        Ok(Some(s))
    }

    fn user_obj(&mut self, depth: u32, rec: usize) -> R<()> {
        const KEYS: [&[u8]; 6] = [b"email", b"age", b"first_name", b"address", b"tags", b"password"];
        const IDS: [i32; 6] = [F_EMAIL, F_AGE, F_FIRST, F_ADDRESS, F_TAGS, F_PASSWORD];
        self.put(rec + 17, -1);
        let seen = self.members(depth, &KEYS, &IDS, |s, i| {
            let d = depth + 1;
            match i {
                0 => {
                    if let Some(st) = s.string_field(d, rec + 1, 0, 254)? {
                        if !is_email(s.content(&st)) {
                            s.err(E_EMAIL);
                        }
                    }
                }
                1 => s.age(d, rec + 4)?,
                2 => {
                    s.string_field(d, rec + 5, 1, 100)?;
                }
                3 => {
                    if s.peek() == b'{' {
                        s.address_obj(d, rec)?;
                    } else {
                        s.wrong(d)?;
                    }
                }
                4 => s.tags(d, rec)?,
                _ => {
                    s.string_field(d, rec + 14, 12, u32::MAX)?;
                }
            }
            Ok(())
        })?;
        for i in 0..6 {
            if i != 4 && seen & (1 << i) == 0 {
                self.err_at([S_FIELD, IDS[i], 0, 0], E_REQUIRED);
            }
        }
        Ok(())
    }

    fn address_obj(&mut self, depth: u32, rec: usize) -> R<()> {
        const KEYS: [&[u8]; 2] = [b"city", b"postal_code"];
        const IDS: [i32; 2] = [F_CITY, F_POSTAL];
        let seen = self.members(depth, &KEYS, &IDS, |s, i| {
            if i == 0 {
                s.string_field(depth + 1, rec + 8, 2, 100)?;
            } else if let Some(st) = s.string_field(depth + 1, rec + 11, 0, u32::MAX)? {
                let c = s.content(&st);
                if !(c.len() == 5 && c.iter().all(|b| b.is_ascii_digit())) {
                    s.err(E_PATTERN);
                }
            }
            Ok(())
        })?;
        for i in 0..2 {
            if seen & (1 << i) == 0 {
                self.err_at([S_FIELD, IDS[i], 0, 0], E_REQUIRED);
            }
        }
        Ok(())
    }

    fn age(&mut self, depth: u32, slot: usize) -> R<()> {
        let c = self.peek();
        if c != b'-' && !c.is_ascii_digit() {
            return self.wrong(depth);
        }
        let (a, b) = self.number()?;
        let sl = &self.b[a..b];
        let v: f64 = if sl.len() <= 3 && sl.iter().all(|c| c.is_ascii_digit()) {
            sl.iter().fold(0u32, |n, c| n * 10 + (c - b'0') as u32) as f64
        } else {
            // SAFETY: the number grammar is ASCII.
            unsafe { core::str::from_utf8_unchecked(sl) }.parse::<f64>().map_err(|_| Syntax)?
        };
        if !v.is_finite() || v.trunc() != v {
            self.err(E_TYPE);
        } else if v < 18.0 {
            self.err(E_SMALL);
        } else if v > 120.0 {
            self.err(E_LARGE);
        } else {
            self.put(slot, v as i32);
        }
        Ok(())
    }

    fn tags(&mut self, depth: u32, rec: usize) -> R<()> {
        if self.peek() != b'[' {
            return self.wrong(depth);
        }
        self.p += 1;
        self.u += 1;
        let from = self.x.errs.len();
        self.x.tagbuf.clear();
        self.x.tagspans.clear();
        let off = self.t;
        let mut n = 0usize;
        self.ws();
        if self.peek() == b']' {
            self.p += 1;
            self.u += 1;
        } else {
            loop {
                if n < 10 {
                    self.push([S_INDEX, n as i32, 0, 0]);
                    if self.peek() == b'"' {
                        let s = self.string()?;
                        let slot = self.alloc(3);
                        self.put_str(slot, &s);
                        if s.cps < 1 {
                            self.err(E_SMALL);
                        } else if s.cps > 32 {
                            self.err(E_LARGE);
                        }
                        // UniqueItems: compare decoded content with earlier strings.
                        let span = if s.esc {
                            let a = self.x.tagbuf.len();
                            let mut tmp = core::mem::take(&mut self.x.tagbuf);
                            unescape(&self.b[s.start..s.end], &mut tmp);
                            self.x.tagbuf = tmp;
                            (a, self.x.tagbuf.len(), true)
                        } else {
                            (s.start, s.end, false)
                        };
                        let dup = {
                            let cur = slice_of(self.b, &self.x.tagbuf, span);
                            self.x.tagspans.iter().any(|&o| slice_of(self.b, &self.x.tagbuf, o) == cur)
                        };
                        self.x.tagspans.push(span);
                        if dup {
                            self.err(E_DUP);
                        }
                    } else {
                        let slot = self.alloc(3);
                        let _ = slot;
                        self.wrong(depth + 1)?;
                    }
                    self.pop();
                } else {
                    self.skip(depth + 1)?;
                }
                n += 1;
                self.ws();
                match self.peek() {
                    b',' => {
                        self.p += 1;
                        self.u += 1;
                        self.ws();
                    }
                    b']' => {
                        self.p += 1;
                        self.u += 1;
                        break;
                    }
                    _ => return Err(Syntax),
                }
            }
        }
        if n > 10 {
            let to = self.x.errs.len();
            self.kill(from, to);
            self.err(E_LARGE);
        }
        self.put(rec + 17, n as i32);
        self.put(rec + 18, off as i32);
        Ok(())
    }

    fn import_obj(&mut self) -> R<()> {
        const KEYS: [&[u8]; 1] = [b"users"];
        const IDS: [i32; 1] = [F_USERS];
        let seen = self.members(1, &KEYS, &IDS, |s, _| {
            if s.peek() != b'[' {
                return s.wrong(2);
            }
            s.p += 1;
            s.u += 1;
            let from = s.x.errs.len();
            let mut n = 0usize;
            let mut prev = 1usize; // tape[1] holds the first record
            s.ws();
            if s.peek() == b']' {
                s.p += 1;
                s.u += 1;
            } else {
                loop {
                    if n < 10000 {
                        s.push([S_INDEX, n as i32, 0, 0]);
                        if s.peek() == b'{' {
                            let rec = s.alloc(REC);
                            s.put(prev, rec as i32);
                            prev = rec; // rec+0 links to the next record
                            s.user_obj(3, rec)?;
                        } else {
                            s.wrong(3)?;
                        }
                        s.pop();
                    } else {
                        s.skip(3)?;
                    }
                    n += 1;
                    s.ws();
                    match s.peek() {
                        b',' => {
                            s.p += 1;
                            s.u += 1;
                            s.ws();
                        }
                        b']' => {
                            s.p += 1;
                            s.u += 1;
                            break;
                        }
                        _ => return Err(Syntax),
                    }
                }
            }
            if n < 1 {
                s.err(E_SMALL);
            } else if n > 10000 {
                let to = s.x.errs.len();
                s.kill(from, to);
                s.err(E_LARGE);
            }
            s.put(0, n as i32);
            Ok(())
        })?;
        if seen & 1 == 0 {
            self.err_at([S_FIELD, F_USERS, 0, 0], E_REQUIRED);
        }
        Ok(())
    }
}

fn slice_of<'b>(b: &'b [u8], buf: &'b [u8], span: (usize, usize, bool)) -> &'b [u8] {
    if span.2 { &buf[span.0..span.1] } else { &b[span.0..span.1] }
}

fn hex4(b: &[u8], p: usize) -> R<u32> {
    if p + 4 > b.len() {
        return Err(Syntax);
    }
    let mut v = 0u32;
    for &c in &b[p..p + 4] {
        let d = match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            b'A'..=b'F' => c - b'A' + 10,
            _ => return Err(Syntax),
        };
        v = v * 16 + d as u32;
    }
    Ok(v)
}

/// Strict UTF-8 sequence length at p (no overlongs, surrogates or > U+10FFFF).
fn utf8_len(b: &[u8], p: usize) -> R<usize> {
    let c = b[p];
    let cont = |i: usize| -> bool { p + i < b.len() && b[p + i] & 0xC0 == 0x80 };
    match c {
        0xC2..=0xDF if cont(1) => Ok(2),
        0xE0 if cont(1) && b[p + 1] >= 0xA0 && cont(2) => Ok(3),
        0xE1..=0xEC | 0xEE..=0xEF if cont(1) && cont(2) => Ok(3),
        0xED if cont(1) && b[p + 1] < 0xA0 && cont(2) => Ok(3),
        0xF0 if cont(1) && b[p + 1] >= 0x90 && cont(2) && cont(3) => Ok(4),
        0xF1..=0xF3 if cont(1) && cont(2) && cont(3) => Ok(4),
        0xF4 if cont(1) && b[p + 1] < 0x90 && cont(2) && cont(3) => Ok(4),
        _ => Err(Syntax),
    }
}

fn push_cp(out: &mut Vec<u8>, c: u32) {
    // WTF-8: lone surrogates encode as 3-byte sequences.
    if c < 0x80 {
        out.push(c as u8);
    } else if c < 0x800 {
        out.extend_from_slice(&[0xC0 | (c >> 6) as u8, 0x80 | (c & 0x3F) as u8]);
    } else if c < 0x10000 {
        out.extend_from_slice(&[0xE0 | (c >> 12) as u8, 0x80 | ((c >> 6) & 0x3F) as u8, 0x80 | (c & 0x3F) as u8]);
    } else {
        out.extend_from_slice(&[
            0xF0 | (c >> 18) as u8,
            0x80 | ((c >> 12) & 0x3F) as u8,
            0x80 | ((c >> 6) & 0x3F) as u8,
            0x80 | (c & 0x3F) as u8,
        ]);
    }
}

/// Decode an already-validated string body.
fn unescape(s: &[u8], out: &mut Vec<u8>) {
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c != b'\\' {
            out.push(c);
            i += 1;
            continue;
        }
        let n = s[i + 1];
        i += 2;
        let v = match n {
            b'b' => 8,
            b'f' => 12,
            b'n' => 10,
            b'r' => 13,
            b't' => 9,
            b'u' => {
                let h = hex4(s, i).ok().unwrap();
                i += 4;
                if (0xD800..0xDC00).contains(&h) && i + 6 <= s.len() && s[i] == b'\\' && s[i + 1] == b'u' {
                    let l = hex4(s, i + 2).unwrap_or(0);
                    if (0xDC00..0xE000).contains(&l) {
                        i += 6;
                        push_cp(out, 0x10000 + ((h - 0xD800) << 10) + (l - 0xDC00));
                        continue;
                    }
                }
                push_cp(out, h);
                continue;
            }
            other => other as u32,
        };
        out.push(v as u8);
    }
}

/// Same rule as isEmail in ts/baseline.ts, over WTF-8 bytes. Non-ASCII bytes are
/// never <= 0x20, '@' or '.', so byte and code-unit checks agree.
fn is_email(s: &[u8]) -> bool {
    let at = match s.iter().position(|&c| c == b'@') {
        Some(a) if a > 0 => a,
        _ => return false,
    };
    if s[..at].iter().any(|&c| c <= 0x20) {
        return false;
    }
    let (mut labels, mut run) = (0, 0);
    for &c in &s[at + 1..] {
        if c == b'.' {
            if run == 0 {
                return false;
            }
            labels += 1;
            run = 0;
        } else if c == b'@' || c <= 0x20 {
            return false;
        } else {
            run += 1;
        }
    }
    run > 0 && labels >= 1
}
