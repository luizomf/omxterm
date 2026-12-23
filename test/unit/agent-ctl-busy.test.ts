import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { Client, type Grant } from "../../src/agent-ctl/client";
import { execute, parse } from "../../src/agent-ctl/commands";
import { MAX_AGENT_CONNECTIONS_PER_GRANT } from "../../src/main/agent-endpoint";
import {
  agentBusySentence,
  agentNotGrantedSentence,
} from "../../src/shared/agent-api";
import { useAgentHarness } from "../fixtures/agent-access-harness";

const { cleanups, setup } = useAgentHarness();
// The machine running the tests may itself be an OMXTerm pane.
beforeEach(() => {
  vi.stubEnv("OMXTERM_PANE", undefined);
  vi.stubEnv("OMXTERM_PROFILE", undefined);
  return () => vi.unstubAllEnvs();
});

async function granted() {
  const world = setup();
  world.access.toggle(world.window);
  await world.shown();
  const run = (...args: string[]) =>
    execute(parse([...args, "--profile", world.profile]));
  const refused = () =>
    vi.waitFor(() =>
      expect(world.write).toHaveBeenCalledWith({
        name: "agent.rejected",
        reason: "limit",
      }),
    );
  return { ...world, run, refused };
}

// Holds connections: every one the window allows, but for the free ones.
async function fill(profile: string, free = 0): Promise<Client[]> {
  const file = path.join(profile, "agent-api", "grants", "1.json");
  const value = JSON.parse(readFileSync(file, "utf8")) as Omit<
    Grant,
    "token"
  > & { token: string };
  const grant = { ...value, token: Buffer.from(value.token, "hex") };
  const clients: Client[] = [];
  cleanups.push(() => clients.forEach((client) => client.destroy()));
  for (let i = 0; i < MAX_AGENT_CONNECTIONS_PER_GRANT - free; i++) {
    const client = await Client.connect(grant.endpoint);
    clients.push(client);
    await client.handshake(grant, undefined);
  }
  return clients;
}

it("runs every call of a burst past the connection limit", async () => {
  const { profile, run, port, refused } = await granted();
  await fill(profile, 4);
  const texts = Array.from({ length: 20 }, (_, i) => `text ${i}`);
  await Promise.all(texts.map((text) => run("send", "s1", "--text", text)));
  await refused();
  // Each one typed once: a retry never repeats a request.
  expect(port.writes.map(([, data]) => data).sort()).toEqual([...texts].sort());
});

it("gets through once a connection is free", async () => {
  const { profile, run, refused } = await granted();
  const clients = await fill(profile);
  const call = run("status");
  await refused();
  clients[0]!.end();
  await expect(call).resolves.toMatchObject({ code: 0 });
});

it("says the window is busy, not that it doesn't allow agents", async () => {
  const { profile, run } = await granted();
  await fill(profile);
  await expect(run("status")).rejects.toMatchObject({
    exitCode: 1,
    message: agentBusySentence(),
  });
});

it("says agents aren't allowed when the grant ends while it waits", async () => {
  const { profile, run, access, window, refused } = await granted();
  await fill(profile);
  const call = run("status");
  const answer = expect(call).rejects.toMatchObject({
    exitCode: 3,
    message: agentNotGrantedSentence(),
  });
  await refused();
  access.toggle(window);
  await answer;
});
