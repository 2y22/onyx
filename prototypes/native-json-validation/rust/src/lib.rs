// PROTOTYPE — throwaway. Raw Node-API binding (hand-declared, no crates), so the
// boundary work is identical to the Zig add-on.
#![allow(non_camel_case_types)]
mod decode;
use std::cell::RefCell;
use std::ffi::c_void;
use std::os::raw::c_char;

type napi_env = *mut c_void;
type napi_value = *mut c_void;
type napi_callback_info = *mut c_void;
type napi_callback = unsafe extern "C" fn(napi_env, napi_callback_info) -> napi_value;

extern "C" {
    fn napi_get_cb_info(env: napi_env, info: napi_callback_info, argc: *mut usize, argv: *mut napi_value, this: *mut napi_value, data: *mut *mut c_void) -> i32;
    fn napi_get_typedarray_info(env: napi_env, v: napi_value, ty: *mut i32, len: *mut usize, data: *mut *mut c_void, ab: *mut napi_value, off: *mut usize) -> i32;
    fn napi_get_value_int32(env: napi_env, v: napi_value, out: *mut i32) -> i32;
    fn napi_create_int32(env: napi_env, v: i32, out: *mut napi_value) -> i32;
    fn napi_create_function(env: napi_env, name: *const c_char, len: usize, cb: napi_callback, data: *mut c_void, out: *mut napi_value) -> i32;
    fn napi_set_named_property(env: napi_env, obj: napi_value, name: *const c_char, v: napi_value) -> i32;
}

thread_local! { static SCRATCH: RefCell<decode::Scratch> = RefCell::new(decode::Scratch::default()); }

unsafe fn args<const N: usize>(env: napi_env, info: napi_callback_info) -> [napi_value; N] {
    let mut argc = N;
    let mut argv = [std::ptr::null_mut(); N];
    napi_get_cb_info(env, info, &mut argc, argv.as_mut_ptr(), std::ptr::null_mut(), std::ptr::null_mut());
    argv
}
unsafe fn bytes<'a, T>(env: napi_env, v: napi_value) -> &'a mut [T] {
    let (mut ty, mut len, mut data, mut off) = (0i32, 0usize, std::ptr::null_mut(), 0usize);
    napi_get_typedarray_info(env, v, &mut ty, &mut len, &mut data, std::ptr::null_mut(), &mut off);
    if data.is_null() { return &mut []; }
    std::slice::from_raw_parts_mut(data as *mut T, len)
}
unsafe fn int(env: napi_env, v: i32) -> napi_value {
    let mut out = std::ptr::null_mut();
    napi_create_int32(env, v, &mut out);
    out
}

/// decode(bytes: Uint8Array, mode: 0|1, tape: Int32Array): status
unsafe extern "C" fn js_decode(env: napi_env, info: napi_callback_info) -> napi_value {
    let [b, m, t] = args::<3>(env, info);
    let input: &[u8] = bytes::<u8>(env, b);
    let tape: &mut [i32] = bytes::<i32>(env, t);
    let mut mode = 0;
    napi_get_value_int32(env, m, &mut mode);
    let st = SCRATCH.with(|s| decode::decode(input, mode == 1, tape, &mut s.borrow_mut()));
    int(env, st)
}
/// empty(): the bare call cost.
unsafe extern "C" fn js_empty(env: napi_env, _info: napi_callback_info) -> napi_value { int(env, 0) }
/// touch(bytes): receive a byte view and return its length.
unsafe extern "C" fn js_touch(env: napi_env, info: napi_callback_info) -> napi_value {
    let [b] = args::<1>(env, info);
    int(env, bytes::<u8>(env, b).len() as i32)
}
/// copy(bytes, out): byte round trip.
unsafe extern "C" fn js_copy(env: napi_env, info: napi_callback_info) -> napi_value {
    let [b, o] = args::<2>(env, info);
    let (src, dst) = (bytes::<u8>(env, b), bytes::<u8>(env, o));
    let n = src.len().min(dst.len());
    dst[..n].copy_from_slice(&src[..n]);
    int(env, n as i32)
}

#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(env: napi_env, exports: napi_value) -> napi_value {
    let fns: [(&[u8], napi_callback); 4] = [(b"decode\0", js_decode), (b"empty\0", js_empty), (b"touch\0", js_touch), (b"copy\0", js_copy)];
    for (name, f) in fns {
        let mut v = std::ptr::null_mut();
        napi_create_function(env, name.as_ptr() as *const c_char, name.len() - 1, f, std::ptr::null_mut(), &mut v);
        napi_set_named_property(env, exports, name.as_ptr() as *const c_char, v);
    }
    exports
}
