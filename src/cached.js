// Several open tabs share one measurement instead of each starting their own.
export function cached(measure, ms = 1500) {
  let last = null;
  return function read() {
    if (!last || Date.now() - last.at > ms) {
      const value = measure();
      last = { at: Date.now(), value };
      value.catch(() => { last = null; });
    }
    return last.value;
  };
}
