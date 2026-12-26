import { afterEach, describe, expect, it, vi } from "vitest";

import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { encodeLine } from "./encodedLine";
import { mapsShell } from "./mapsShell";
import { BUSY_RETRY_SECONDS, showPlaces, showRoute } from "./mapsTools";
import { shownPlacesOf, shownRouteOf } from "./storedOutput";
import { showRouteInputOf } from "./toolInput";

import type { HostShell } from "@/lib/hostShell";

const shellWith = (answers: Record<string, unknown>) => {
  const request = installHostShell({ maps: 1 }, shellAnswers(answers));
  return { shell: mapsShell() as HostShell, request };
};

afterEach(() => {
  removeHostShell();
});

const input = {
  title: "Lunch",
  places: [
    { name: "Zum Wildschütz", near: "Kreuzberg" },
    { name: "Ahoy", rating: 4.4, rating_source: "Google", note: "Brunch" },
    { name: "Seehaus" },
  ],
};

const found = {
  places: [
    {
      id: "p1",
      found: true,
      name: "Wildschütz",
      address: "Wiener Straße 1",
      latitude: 52.498612345,
      longitude: 13.418312345,
      placeId: "I1",
      precision: "place",
      extra: "ignored",
    },
    {
      id: "p2",
      found: true,
      latitude: 52.5,
      longitude: 13.4,
      precision: "address",
    },
    { id: "p3", found: false, reason: "notFound" },
  ],
};

describe("show_places", () => {
  it("asks once more for the places the map service was busy for", async () => {
    let calls = 0;
    const request = installHostShell(
      { maps: 1 },
      vi.fn((_method: string, params?: unknown) => {
        calls += 1;
        const asked = (params as { places: { id: string }[] }).places;
        return Promise.resolve({
          places: asked.map(({ id }) =>
            calls === 1 && id !== "p1"
              ? { id, found: false, reason: "busy" }
              : {
                  id,
                  found: true,
                  latitude: 48,
                  longitude: 11,
                  precision: "place",
                },
          ),
        });
      }),
    );
    const sleep = vi.fn(() => Promise.resolve());
    const answer = await showPlaces(
      mapsShell() as HostShell,
      input,
      undefined,
      { sleep },
    );
    expect(sleep).toHaveBeenCalledWith(BUSY_RETRY_SECONDS);
    expect(request).toHaveBeenLastCalledWith("maps.findPlaces", {
      places: [
        { id: "p2", name: "Ahoy" },
        { id: "p3", name: "Seehaus" },
      ],
    });
    expect(
      answer.ok &&
        (answer.result as { places: { found: boolean }[] }).places.every(
          (place) => place.found,
        ),
    ).toBe(true);
  });

  it("asks the app for the places and answers with what the card draws", async () => {
    const { shell, request } = shellWith({ "maps.findPlaces": found });
    const answer = await showPlaces(shell, input);

    expect(request).toHaveBeenCalledWith("maps.findPlaces", {
      places: [
        { id: "p1", name: "Zum Wildschütz", near: "Kreuzberg" },
        { id: "p2", name: "Ahoy" },
        { id: "p3", name: "Seehaus" },
      ],
    });
    expect(answer.ok).toBe(true);
    const result = answer.ok ? (answer.result as Record<string, unknown>) : {};
    expect(result.summary).toBe(
      "Found: Zum Wildschütz. Not found: Seehaus (notFound). Shown at their address: Ahoy.",
    );
    expect(shownPlacesOf({ status: "success", result })).toEqual({
      title: "Lunch",
      places: [
        {
          id: "p1",
          name: "Zum Wildschütz",
          found: true,
          systemName: "Wildschütz",
          address: "Wiener Straße 1",
          latitude: 52.49861,
          longitude: 13.41831,
          placeId: "I1",
          precision: "place",
        },
        {
          id: "p2",
          name: "Ahoy",
          found: true,
          latitude: 52.5,
          longitude: 13.4,
          precision: "address",
          rating: 4.4,
          ratingSource: "Google",
          note: "Brunch",
        },
        { id: "p3", name: "Seehaus", found: false, reason: "notFound" },
      ],
    });
  });

  it("tells the model which argument is wrong, without asking the app", async () => {
    const { shell, request } = shellWith({ "maps.findPlaces": found });
    const answer = await showPlaces(shell, {
      places: [{ name: "A", stars: 5 }],
    });
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [{ path: "$.places[0].stars" }],
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("says maps are not available when a policy keeps data in the app", async () => {
    const { shell } = shellWith({
      "maps.findPlaces": () => {
        throw { code: "unavailable", message: "policy" };
      },
    });
    const answer = await showPlaces(shell, input);
    expect(answer).toMatchObject({ ok: false });
    expect(!answer.ok && answer.error).toMatch(/not available/);
  });

  it("tolerates answers the contract rules out", async () => {
    const { shell } = shellWith({
      "maps.findPlaces": {
        places: [
          { id: "p1", found: false },
          { id: "p2", found: true },
          { id: "p3", found: true, latitude: 52.5 },
        ],
      },
    });
    const answer = await showPlaces(shell, input);
    expect(answer.ok).toBe(true);
    const result = answer.ok ? answer.result : null;
    expect(shownPlacesOf({ status: "success", result })?.places).toEqual([
      { id: "p1", name: "Zum Wildschütz", found: false },
      {
        id: "p2",
        name: "Ahoy",
        found: true,
        rating: 4.4,
        ratingSource: "Google",
        note: "Brunch",
      },
      { id: "p3", name: "Seehaus", found: true },
    ]);
  });

  it("refuses an answer for other places than it asked", async () => {
    const { shell } = shellWith({
      "maps.findPlaces": {
        places: [found.places[1], found.places[0], found.places[2]],
      },
    });
    expect((await showPlaces(shell, input)).ok).toBe(false);
  });

  it("stops when the turn is stopped, whatever the app still does", async () => {
    const { shell } = shellWith({
      "maps.findPlaces": () => new Promise(() => {}),
    });
    const controller = new AbortController();
    const answer = showPlaces(shell, input, {
      toolCallId: "call",
      messageId: "message",
      chatId: null,
      signal: controller.signal,
    });
    controller.abort();
    expect(await answer).toEqual({
      ok: false,
      error: "The map lookup was stopped.",
    });
  });
});

describe("show_route", () => {
  const route = {
    from: { name: "Hauptbahnhof", near: "Berlin" },
    to: { name: "Ahoy" },
  };

  it("answers with the app's route as it came", async () => {
    const answer = {
      found: true,
      mode: "walking",
      from: {
        id: "from",
        found: true,
        name: "Berlin Hbf",
        latitude: 52.52,
        longitude: 13.37,
      },
      to: {
        id: "to",
        found: true,
        latitude: 52.5,
        longitude: 13.4,
        precision: "address",
      },
      meters: 3200,
      seconds: 2580,
      path: [
        [52.52, 13.37],
        [52.5, 13.4],
      ],
    };
    const { shell, request } = shellWith({ "maps.route": answer });
    const result = await showRoute(shell, { ...route, mode: "walking" });

    expect(request).toHaveBeenCalledWith("maps.route", {
      from: { id: "from", name: "Hauptbahnhof", near: "Berlin" },
      to: { id: "to", name: "Ahoy" },
      mode: "walking",
    });
    const { path, ...rest } = answer;
    expect(result).toEqual({
      ok: true,
      result: { ...rest, line: encodeLine(path) },
    });
    const read = showRouteInputOf(route);
    expect(
      shownRouteOf(
        { status: "success", result: result.ok ? result.result : null },
        read.ok ? read.value : null,
      ),
    ).toMatchObject({
      found: true,
      from: { name: "Hauptbahnhof", systemName: "Berlin Hbf" },
      to: { name: "Ahoy", precision: "address" },
      meters: 3200,
    });
  });

  it("tolerates a missing route without a reason", async () => {
    const answer = {
      found: false,
      mode: "driving",
      from: { id: "from", found: false },
      to: { id: "to", found: false },
    };
    const { shell } = shellWith({ "maps.route": answer });
    expect(await showRoute(shell, route)).toEqual({ ok: true, result: answer });
    const read = showRouteInputOf(route);
    expect(
      shownRouteOf(
        { status: "success", result: answer },
        read.ok ? read.value : null,
      ),
    ).toMatchObject({ found: false, from: { found: false } });
  });

  it("passes on a route the app could not find", async () => {
    const answer = {
      found: false,
      mode: "driving",
      from: { id: "from", found: true, latitude: 52.52, longitude: 13.37 },
      to: { id: "to", found: false, reason: "notFound" },
      reason: "notFound",
    };
    const { shell } = shellWith({ "maps.route": answer });
    expect(await showRoute(shell, route)).toEqual({ ok: true, result: answer });
  });
});
