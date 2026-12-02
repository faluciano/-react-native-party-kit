import { describe, expect, test } from "bun:test";
import { shareStructure } from "../src/share";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("shareStructure", () => {
  const state = {
    status: "playing",
    players: {
      a: { id: "a", name: "Ana", connected: true },
      b: { id: "b", name: "Ben", connected: true },
    },
    table: { discard: ["AS", "2C"], draw: 40 },
    turn: 3,
    winner: null as string | null,
  };

  test("an equal value returns the previous one itself", () => {
    expect(shareStructure(state, clone(state))).toBe(state);
  });

  test("the result always equals the next value", () => {
    const next = clone(state);
    next.turn = 4;
    next.table.discard.push("9H");
    next.players.a.connected = false;
    expect(shareStructure(state, next)).toEqual(next);
  });

  test("unchanged subtrees keep their identity, changed ones do not", () => {
    const next = clone(state);
    next.turn = 4;
    next.players.b.name = "Benny";

    const shared = shareStructure(state, next);
    expect(shared).not.toBe(state);
    expect(shared.table).toBe(state.table);
    expect(shared.table.discard).toBe(state.table.discard);
    expect(shared.players).not.toBe(state.players);
    expect(shared.players.a).toBe(state.players.a);
    expect(shared.players.b).not.toBe(state.players.b);
    expect(shared.players.b.name).toBe("Benny");
  });

  test("arrays: a changed, added or removed element makes a new array", () => {
    const previous = { list: [{ n: 1 }, { n: 2 }, { n: 3 }] };

    const changed = shareStructure(previous, {
      list: [{ n: 1 }, { n: 9 }, { n: 3 }],
    });
    expect(changed.list).not.toBe(previous.list);
    expect(changed.list[0]).toBe(previous.list[0]);
    expect(changed.list[1]).toEqual({ n: 9 });
    expect(changed.list[2]).toBe(previous.list[2]);

    const longer = shareStructure(previous, {
      list: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }],
    });
    expect(longer.list).toHaveLength(4);
    expect(longer.list[2]).toBe(previous.list[2]);

    const shorter = shareStructure(previous, { list: [{ n: 1 }] });
    expect(shorter.list).toEqual([{ n: 1 }]);
    expect(shorter.list).not.toBe(previous.list);
    expect(shorter.list[0]).toBe(previous.list[0]);
  });

  test("objects: an added or removed key makes a new object", () => {
    const previous = { a: { x: 1 }, b: { y: 2 } };

    const added = shareStructure(previous, clone({ ...previous, c: 3 }));
    expect(added).toEqual({ a: { x: 1 }, b: { y: 2 }, c: 3 });
    expect(added.a).toBe(previous.a);

    const removed = shareStructure(previous, { a: { x: 1 } });
    expect(removed).toEqual({ a: { x: 1 } });
    expect(removed).not.toBe(previous);
    expect(removed.a).toBe(previous.a);
  });

  test("a key that exists with undefined is not the same as a missing key", () => {
    const previous = { a: 1 };
    const next = { a: 1, b: undefined };
    const shared = shareStructure(previous, next);
    expect(shared).not.toBe(previous);
    expect(Object.keys(shared)).toEqual(["a", "b"]);
  });

  test("null, primitives and type changes take the next value", () => {
    expect(shareStructure({ v: null }, { v: 0 })).toEqual({ v: 0 });
    expect(shareStructure({ v: 0 }, { v: null })).toEqual({ v: null });
    expect(shareStructure({ v: "1" }, { v: 1 })).toEqual({ v: 1 });
    expect(shareStructure({ v: [1] }, { v: { 0: 1 } })).toEqual({
      v: { 0: 1 },
    });
    expect(shareStructure({ v: { 0: 1 } }, { v: [1] })).toEqual({ v: [1] });
    expect(shareStructure(null, { a: 1 })).toEqual({ a: 1 });
    expect(shareStructure({ a: 1 }, null)).toBeNull();
    expect(shareStructure(1, 2)).toBe(2);
    expect(shareStructure(undefined, "x")).toBe("x");
  });

  test("NaN and -0 follow Object.is", () => {
    const previous = { n: NaN, z: 0 };
    expect(shareStructure(previous, { n: NaN, z: 0 })).toBe(previous);
    expect(Object.is(shareStructure(previous, { n: NaN, z: -0 }).z, -0)).toBe(
      true,
    );
  });

  test("neither argument is modified", () => {
    const previous = clone(state);
    const next = clone(state);
    next.turn = 9;
    const nextBefore = clone(next);
    const nextTable = next.table;
    shareStructure(previous, next);
    expect(previous).toEqual(state);
    expect(next).toEqual(nextBefore);
    expect(next.table).toBe(nextTable);
  });

  test("class instances are compared by identity, not walked", () => {
    const when = new Date(0);
    const previous = { when };
    expect(shareStructure(previous, { when })).toBe(previous);
    const other = new Date(0);
    expect(shareStructure(previous, { when: other }).when).toBe(other);
  });

  test('a "__proto__" key from parsed JSON stays an own property', () => {
    const next = JSON.parse('{"__proto__":{"polluted":true},"a":1}') as Record<
      string,
      unknown
    >;
    const shared = shareStructure({ a: 2 }, next);
    expect(Object.keys(shared).sort()).toEqual(["__proto__", "a"]);
    expect(Object.getPrototypeOf(shared)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});
