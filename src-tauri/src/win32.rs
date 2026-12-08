//! Native Windows Win32 helpers for focus-free desktop restoration,
//! taskbar/Alt-Tab styling (`WS_EX_TOOLWINDOW`), and Windows Startup registry integration.

#[cfg(windows)]
mod platform {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
        HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        SW_SHOWNOACTIVATE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const APP_VALUE_NAME: &str = "Quran Widget";

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn show_no_activate(hwnd: isize) {
        unsafe {
            ShowWindow(hwnd as HWND, SW_SHOWNOACTIVATE);
        }
    }

    pub fn apply_taskbar_style(hwnd: isize, skip_taskbar: bool) {
        unsafe {
            let h = hwnd as HWND;
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
            let next = if skip_taskbar {
                (ex | (WS_EX_TOOLWINDOW as isize)) & !(WS_EX_APPWINDOW as isize)
            } else {
                (ex & !(WS_EX_TOOLWINDOW as isize)) | (WS_EX_APPWINDOW as isize)
            };
            if next != ex {
                SetWindowLongPtrW(h, GWL_EXSTYLE, next);
                SetWindowPos(
                    h,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }

    pub fn set_auto_launch(enabled: bool) -> Result<(), String> {
        // Never pollute Windows startup with debug binaries during local development
        if cfg!(debug_assertions) {
            return Ok(());
        }

        let exe = std::env::current_exe().map_err(|e| format!("Cannot resolve exe path: {e}"))?;
        let exe_cmd = format!("\"{}\"", exe.display());

        let subkey = to_wide(RUN_SUBKEY);
        let value_name = to_wide(APP_VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();

        unsafe {
            let status = RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_SET_VALUE,
                &mut hkey,
            );
            if status != 0 {
                return Err(format!("RegOpenKeyExW failed with code {status}"));
            }

            let result = if enabled {
                let data = to_wide(&exe_cmd);
                let byte_len = (data.len() * std::mem::size_of::<u16>()) as u32;
                let res = RegSetValueExW(
                    hkey,
                    value_name.as_ptr(),
                    0,
                    REG_SZ,
                    data.as_ptr() as *const u8,
                    byte_len,
                );
                if res == 0 {
                    Ok(())
                } else {
                    Err(format!("RegSetValueExW failed with code {res}"))
                }
            } else {
                let res = RegDeleteValueW(hkey, value_name.as_ptr());
                // ERROR_FILE_NOT_FOUND (2) is fine when disabling
                if res == 0 || res == 2 {
                    Ok(())
                } else {
                    Err(format!("RegDeleteValueW failed with code {res}"))
                }
            };

            RegCloseKey(hkey);
            result
        }
    }

    pub fn is_auto_launch_enabled() -> bool {
        let subkey = to_wide(RUN_SUBKEY);
        let value_name = to_wide(APP_VALUE_NAME);
        let mut hkey: HKEY = std::ptr::null_mut();

        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut hkey,
            ) != 0
            {
                return false;
            }
            let exists = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            ) == 0;
            RegCloseKey(hkey);
            exists
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn show_no_activate(_hwnd: isize) {}
    pub fn apply_taskbar_style(_hwnd: isize, _skip_taskbar: bool) {}
    pub fn set_auto_launch(_enabled: bool) -> Result<(), String> {
        Ok(())
    }
    pub fn is_auto_launch_enabled() -> bool {
        false
    }
}

pub use platform::{apply_taskbar_style, is_auto_launch_enabled, set_auto_launch, show_no_activate};
