use super::*;

#[test]
fn missing_replaced_and_busy_windows_are_never_opened() {
    for (ready, updating) in [(false, false), (true, true), (false, true)] {
        assert!(!show_setup(ready, updating, || panic!("must not open")));
    }
    assert!(!show_setup(true, false, || false));
}

#[test]
fn repeated_requests_only_ask_the_existing_owner_to_focus() {
    let mut focused = 0;
    for _ in 0..2 {
        assert!(show_setup(true, false, || {
            focused += 1;
            true
        }));
    }
    assert_eq!(focused, 2);
}
