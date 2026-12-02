/**
 * Structural sharing between two versions of a JSON-like value.
 *
 * Returns a value equal to `next` that reuses every subtree of `previous`
 * that is deeply equal to its counterpart. When nothing differs, `previous`
 * itself is returned.
 *
 * A client receives each state update as freshly parsed JSON, so every object
 * in it is new even when the update repeats what the client already has.
 * Passing the update through this keeps the identity of the parts that did not
 * change: React skips the render when nothing changed at all, and `useMemo` /
 * `React.memo` keyed on a slice of state (`state.players`, one player's hand)
 * hold when only some other slice moved.
 *
 * Plain objects and arrays are compared member by member; anything else
 * (primitives, class instances, dates) is compared with `Object.is`. Neither
 * argument is modified. The cost is one walk of `next`.
 *
 * @param previous - The value held now.
 * @param next - The value replacing it.
 */
export function shareStructure<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next;
  if (
    typeof previous !== "object" ||
    typeof next !== "object" ||
    previous === null ||
    next === null
  ) {
    return next;
  }

  if (Array.isArray(next)) {
    if (!Array.isArray(previous)) return next;
    let same = previous.length === next.length;
    const shared: unknown[] = new Array(next.length);
    for (let i = 0; i < next.length; i++) {
      const item = shareStructure(previous[i], next[i]);
      shared[i] = item;
      if (same && !Object.is(item, previous[i])) same = false;
    }
    return (same ? previous : shared) as T;
  }

  if (
    Array.isArray(previous) ||
    !isPlainObject(previous) ||
    !isPlainObject(next)
  )
    return next;

  const nextKeys = Object.keys(next);
  let same = Object.keys(previous).length === nextKeys.length;
  const shared: Record<string, unknown> = {};
  for (const key of nextKeys) {
    const had = Object.prototype.hasOwnProperty.call(previous, key);
    const value = shareStructure(
      had ? previous[key] : undefined,
      (next as Record<string, unknown>)[key],
    );
    // defineProperty, not assignment: a "__proto__" key from parsed JSON is an
    // ordinary own property and must stay one.
    Object.defineProperty(shared, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    if (same && (!had || !Object.is(value, previous[key]))) same = false;
  }
  return (same ? previous : shared) as T;
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
