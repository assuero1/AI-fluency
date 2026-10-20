export function createSelectableGestureArbiter() {
  return {
    longPress(action: () => void) {
      action();
    },
    press(action: () => void) {
      action();
      return true;
    },
  };
}
