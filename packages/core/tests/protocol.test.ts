import { describe, expect, test } from "bun:test";
import {
  ErrorCodes,
  MessageTypes,
  type ClientMessage,
  type HostMessage,
} from "../src/protocol";

describe("Protocol Definitions", () => {
  test("MessageTypes constants should match string values", () => {
    expect(MessageTypes.JOIN).toBe("JOIN");
    expect(MessageTypes.ACTION).toBe("ACTION");
    expect(MessageTypes.WELCOME).toBe("WELCOME");
  });

  test("ErrorCodes constants should include admission and eviction codes", () => {
    expect(ErrorCodes.INVALID_MESSAGE).toBe("INVALID_MESSAGE");
    expect(ErrorCodes.INVALID_SECRET).toBe("INVALID_SECRET");
    expect(ErrorCodes.ALREADY_JOINED).toBe("ALREADY_JOINED");
    expect(ErrorCodes.JOIN_FAILED).toBe("JOIN_FAILED");
    expect(ErrorCodes.JOIN_REJECTED).toBe("JOIN_REJECTED");
    expect(ErrorCodes.KICKED).toBe("KICKED");
    expect(ErrorCodes.FORBIDDEN_ACTION).toBe("FORBIDDEN_ACTION");
    expect(ErrorCodes.NOT_JOINED).toBe("NOT_JOINED");
    expect(ErrorCodes.RATE_LIMITED).toBe("RATE_LIMITED");
    expect(ErrorCodes.ACTION_FAILED).toBe("ACTION_FAILED");
    expect(ErrorCodes.ROOM_FULL).toBe("ROOM_FULL");
  });

  test("ClientMessage types should be valid", () => {
    const joinMsg: ClientMessage = {
      type: "JOIN",
      payload: {
        name: "Test User",
        avatar: "🤖",
        secret: "0123456789abcdef0123456789abcdef",
      },
    };
    expect(joinMsg.type).toBe(MessageTypes.JOIN);
  });

  test("HostMessage types should be valid", () => {
    const welcomeMsg: HostMessage = {
      type: "WELCOME",
      payload: {
        playerId: "123",
        state: {},
        serverTime: Date.now(),
      },
    };
    expect(welcomeMsg.type).toBe(MessageTypes.WELCOME);
  });
});
