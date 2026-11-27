import { AccessToken, RoomServiceClient, ServerError, type VideoGrant } from "livekit-server-sdk";
import { env } from "../../config/env.js";
import { serviceUnavailable } from "../../lib/errors.js";

export type LiveRole = "INSTRUCTOR" | "STUDENT";

/** What each role may do in the room. Enforced by LiveKit itself, from the signed token. */
export function grantFor(role: LiveRole, roomName: string): VideoGrant {
  if (role === "INSTRUCTOR") {
    return { roomJoin: true, room: roomName, canPublish: true, canPublishData: true, canSubscribe: true, roomAdmin: true };
  }
  // Students watch, listen and chat (chat travels as data messages); no camera or microphone.
  return { roomJoin: true, room: roomName, canPublish: false, canPublishData: true, canSubscribe: true };
}

function credentials() {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = env;
  if (!url || !apiKey || !apiSecret) throw serviceUnavailable("Live classes are not configured", "LIVE_NOT_CONFIGURED");
  return { url, apiKey, apiSecret };
}

export async function createJoinToken(input: { roomName: string; role: LiveRole; userId: string; name: string }) {
  const { url, apiKey, apiSecret } = credentials();
  const token = new AccessToken(apiKey, apiSecret, {
    identity: input.userId,
    name: input.name,
    ttl: env.LIVEKIT_TOKEN_TTL_SECONDS,
  });
  token.addGrant(grantFor(input.role, input.roomName));
  return { token: await token.toJwt(), url };
}

/** LiveKit answers 404 / "not_found" for a room that does not exist (nobody ever joined it). */
export const isRoomNotFound = (err: unknown) => err instanceof ServerError && (err.status === 404 || err.code === "not_found");

/** The server-side part of LiveKit that needs the network; replaceable in tests. */
export interface RoomControl {
  /** Disconnects everyone and removes the room. A room nobody ever joined is not an error. */
  deleteRoom(roomName: string): Promise<void>;
}

const livekitRooms: RoomControl = {
  async deleteRoom(roomName) {
    const { url, apiKey, apiSecret } = credentials();
    // The service API is HTTP(S) on the same host as the websocket URL.
    const client = new RoomServiceClient(url.replace(/^ws/, "http"), apiKey, apiSecret);
    try {
      await client.deleteRoom(roomName);
    } catch (err) {
      if (isRoomNotFound(err)) return;
      throw err;
    }
  },
};

let rooms: RoomControl = livekitRooms;
export const roomControl = (): RoomControl => rooms;
export function setRoomControl(replacement: RoomControl | null) {
  rooms = replacement ?? livekitRooms;
}
