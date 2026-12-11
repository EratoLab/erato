import { expect, Page, Request, Route, test } from "@playwright/test";

import {
  abortActiveStreamingRequest,
  chatIdFromUrl,
  chatIsReadyToChat,
  ensureOpenSidebar,
  sendFirstMessage,
  setupStreamingRequestAbortHook,
} from "./shared";
import { TAG_CI } from "./tags";
import { watchView } from "./viewWatch";

/**
 * A send that gets no answer goes again by itself, carrying the same
 * client_message_id, and the server saves it once. These tests break the
 * connection at each point a phone loses it and check both what the person
 * sees and what the server saved.
 *
 * Prompts start with "fast" (the mock answers "Quick response!") or "long
 * running N" (one line per second, then "Complete!"). The mock matches by
 * substring, so the rest of a prompt avoids words such as "hi", "test",
 * "slow" or "cat".
 */

const SUBMIT = "**/api/v1beta/me/messages/submitstream";
const WAITING = "Waiting for the connection…";

const textbox = (page: Page) =>
  page.getByRole("textbox", { name: "Type a message..." });

/** A marker unique to one test run, so parallel tests never match it. */
const marker = (label: string) =>
  `${label}-${Math.random().toString(16).slice(2, 10)}`;

const selectMockModel = async (page: Page) => {
  const modelSelectorButton = page.locator(
    'button[aria-controls="model-selector-dropdown"]',
  );
  await expect(modelSelectorButton).toBeVisible();
  await modelSelectorButton.click();
  await page.getByRole("menuitem", { name: "Mock-LLM", exact: true }).click();
  await expect(modelSelectorButton).toContainText("Mock-LLM");
};

const openNewChat = async (page: Page) => {
  await page.goto("/");
  await chatIsReadyToChat(page);
  await selectMockModel(page);
};

type SubmitSeen = { clientMessageId?: string; resend?: string };

/** Every submitstream request the page sends, in order. */
const watchSubmits = (page: Page): SubmitSeen[] => {
  const seen: SubmitSeen[] = [];
  page.on("request", (request: Request) => {
    if (!request.url().includes("/api/v1beta/me/messages/submitstream")) {
      return;
    }
    const body = request.postDataJSON() as { client_message_id?: string };
    seen.push({
      clientMessageId: body?.client_message_id,
      resend: request.headers()["x-erato-resend"],
    });
  });
  return seen;
};

type ServerMessage = {
  id: string;
  previous_message_id?: string;
  role: string;
  is_message_in_active_thread: boolean;
  client_message_id?: string;
  content: { content_type: string; text?: string }[];
};

const textOf = (message: ServerMessage) =>
  message.content
    .filter((part) => part.content_type === "text")
    .map((part) => part.text ?? "")
    .join("");

/** The chat's messages as the server stored them. */
const serverMessages = async (page: Page, chatId: string) => {
  const response = await page.request.get(
    `/api/v1beta/chats/${chatId}/messages`,
  );
  expect(response.ok(), `messages of ${chatId}`).toBe(true);
  const body = (await response.json()) as { messages: ServerMessage[] };
  return body.messages;
};

/** What the server holds for one sent text: its user messages and answers. */
const savedTurn = async (page: Page, chatId: string, text: string) => {
  const messages = (await serverMessages(page, chatId)).filter(
    (message) => message.is_message_in_active_thread,
  );
  const users = messages.filter(
    (message) => message.role === "user" && textOf(message).includes(text),
  );
  const userIds = new Set(users.map((message) => message.id));
  return {
    users,
    // Only the answers to this text: an earlier turn's answer is not one.
    assistants: messages.filter(
      (message) =>
        message.role === "assistant" &&
        message.previous_message_id !== undefined &&
        userIds.has(message.previous_message_id),
    ),
  };
};

/** Ids of the person's chats that hold a user message with this text. */
const chatsHolding = async (page: Page, text: string) => {
  const response = await page.request.get("/api/v1beta/me/recent_chats");
  expect(response.ok()).toBe(true);
  const { chats } = (await response.json()) as { chats: { id: string }[] };
  const holding: string[] = [];
  for (const chat of chats.slice(0, 20)) {
    const messages = await serverMessages(page, chat.id);
    if (messages.some((m) => m.role === "user" && textOf(m).includes(text))) {
      holding.push(chat.id);
    }
  }
  return holding;
};

/** Expects one saved user message and one answer, and nothing else anywhere. */
const expectSavedOnce = async (page: Page, chatId: string, text: string) => {
  await expect
    .poll(async () => (await savedTurn(page, chatId, text)).users.length, {
      message: "the sent text is saved exactly once",
      timeout: 15000,
    })
    .toBe(1);
  const { users, assistants } = await savedTurn(page, chatId, text);
  expect(users[0].client_message_id, "saved with its client id").toBeTruthy();
  expect(assistants, "exactly one answer").toHaveLength(1);
  expect(await chatsHolding(page, text), "no other chat holds it").toEqual([
    chatId,
  ]);
};

const expectOneBubble = async (page: Page, text: string) =>
  expect(
    page.getByTestId("message-user").filter({ hasText: text }),
  ).toHaveCount(1);

test.describe("A send that gets no answer goes again by itself", () => {
  test(
    "a new chat's redirect is a URL rewrite: no reload, the same view",
    { tag: TAG_CI },
    async ({ page }) => {
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("baseline")}`;

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      await expectOneBubble(page, text);
      await view.expectNoReload({ acrossRedirect: true });

      expect(submits, "nothing lost, nothing sent again").toHaveLength(1);
      expect(submits[0].resend).toBeUndefined();
      await expectSavedOnce(page, chatIdFromUrl(page), text);
    },
  );

  test(
    "a new chat's first send lost on the way is sent again and saved once",
    { tag: TAG_CI },
    async ({ page }) => {
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("lost-on-the-way")}`;

      // The first try never reaches the server.
      let tries = 0;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries === 1) await route.abort("connectionreset");
        else await route.continue();
      });

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");

      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      await expectOneBubble(page, text);
      await view.expectNoReload({ acrossRedirect: true });

      expect(submits).toHaveLength(2);
      expect(submits[0].clientMessageId).toBeTruthy();
      expect(submits[1].clientMessageId).toBe(submits[0].clientMessageId);
      expect(submits[0].resend, "the first try is not marked").toBeUndefined();
      expect(submits[1].resend).toBe("1");

      await expectSavedOnce(page, chatIdFromUrl(page), text);
    },
  );

  test(
    "an answer lost after the server saved the send is replayed, not saved twice",
    { tag: TAG_CI },
    async ({ page }) => {
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("answer-lost")}`;

      // The first try reaches the server and completes there, but its answer
      // never reaches the page.
      let tries = 0;
      let announcedChatId: string | undefined;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries > 1) return route.continue();
        const response = await route.fetch();
        const body = await response.text();
        announcedChatId = /"chat_created"[^\n]*?"chat_id":"([0-9a-f-]+)"/.exec(
          body,
        )?.[1];
        if (!announcedChatId) {
          announcedChatId = /"chat_id":"([0-9a-f-]+)"[^\n]*"chat_created"/.exec(
            body,
          )?.[1];
        }
        await route.abort("connectionreset");
      });

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");

      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      await expectOneBubble(page, text);
      await view.expectNoReload({ acrossRedirect: true });

      expect(submits).toHaveLength(2);
      expect(submits[1].clientMessageId).toBe(submits[0].clientMessageId);
      expect(submits[1].resend).toBe("1");

      // The page leads to the chat the first try created; the replay made none.
      const chatId = chatIdFromUrl(page);
      expect(announcedChatId, "the first try announced its chat").toBeTruthy();
      expect(chatId).toBe(announcedChatId);
      await expectSavedOnce(page, chatId, text);

      // A reload shows the same single turn.
      await page.reload();
      await chatIsReadyToChat(page, { expectAssistantResponse: true });
      await expectOneBubble(page, text);
      await expect(page.getByTestId("message-assistant")).toHaveCount(1);
    },
  );

  test(
    "an answer still running when its connection is lost is followed to the end",
    { tag: TAG_CI },
    async ({ page }) => {
      test.setTimeout(90000);
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `long running 6 ${marker("running")}`;

      // The first try reaches the server, which saves it and starts the
      // answer; the connection drops before the page hears anything.
      let tries = 0;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries > 1) return route.continue();
        await route.fetch({ timeout: 2500 }).catch(() => undefined);
        await route.abort("connectionreset");
      });

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");

      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Complete!",
        { timeout: 45000 },
      );
      await chatIsReadyToChat(page, { expectAssistantResponse: true });
      await expectOneBubble(page, text);
      await expect(page.getByTestId("message-assistant")).toHaveCount(1);
      await view.expectNoReload({ acrossRedirect: true });

      expect(submits).toHaveLength(2);
      expect(submits[1].clientMessageId).toBe(submits[0].clientMessageId);
      expect(submits[1].resend).toBe("1");
      await expectSavedOnce(page, chatIdFromUrl(page), text);
    },
  );

  test(
    "offline, the send waits with a note and goes once the network is back",
    { tag: TAG_CI },
    async ({ page, context }) => {
      // An existing chat: the follow-up path, not the new-chat redirect.
      await openNewChat(page);
      const firstText = `fast ${marker("before-offline")}`;
      const chatId = await sendFirstMessage(page, firstText);
      await chatIsReadyToChat(page, { expectAssistantResponse: true });

      const submits = watchSubmits(page);
      const text = `fast ${marker("offline")}`;
      const view = await watchView(page);
      await context.setOffline(true);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");

      // The optimistic turn stays, and its placeholder says what it waits for.
      await expectOneBubble(page, text);
      await expect(page.getByText(WAITING)).toBeVisible({ timeout: 10000 });
      // eslint-disable-next-line playwright/no-wait-for-timeout -- bounded absence window: an offline send does not loop while it waits
      await page.waitForTimeout(1500);
      expect(submits.length, "nothing goes out while offline").toBeLessThan(3);

      await context.setOffline(false);
      await expect(page.getByText(WAITING)).toHaveCount(0, { timeout: 20000 });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 20000 },
      );
      await expectOneBubble(page, text);
      await expect(page).toHaveURL(new RegExp(`/chat/${chatId}`));

      const ids = new Set(submits.map((submit) => submit.clientMessageId));
      expect(ids.size, "every try carries the same id").toBe(1);
      expect(submits.at(-1)?.resend).toBeTruthy();
      await expectSavedOnce(page, chatId, text);
      await view.expectNoReload();
    },
  );

  test(
    "Stop while a send waits puts the text back; sent again, it is saved once",
    { tag: TAG_CI },
    async ({ page, context }) => {
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("stopped")}`;
      const view = await watchView(page);

      await context.setOffline(true);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(page.getByText(WAITING)).toBeVisible({ timeout: 10000 });

      await page.getByTestId("chat-input-stop-generation").click();

      await expect(textbox(page)).toHaveValue(text);
      await expect(
        page.getByTestId("message-user").filter({ hasText: text }),
      ).toHaveCount(0);
      await expect(page.getByText(WAITING)).toHaveCount(0);

      // Back online, nothing goes out by itself after the Stop.
      const triesAtStop = submits.length;
      await context.setOffline(false);
      // eslint-disable-next-line playwright/no-wait-for-timeout -- bounded absence window: outlasts the first resend's wait (immediate once online, then 1 s) to prove none goes out
      await page.waitForTimeout(3000);
      expect(submits.length, "no send after Stop").toBe(triesAtStop);
      expect(await chatsHolding(page, text)).toEqual([]);

      // Sent again unchanged, it keeps its id and counts as a resend.
      await textbox(page).press("Enter");
      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      const last = submits.at(-1);
      expect(last?.clientMessageId).toBe(submits[0].clientMessageId);
      expect(last?.resend).toBe("1");
      await expectOneBubble(page, text);
      await view.expectNoReload({ acrossRedirect: true });
      await expectSavedOnce(page, chatIdFromUrl(page), text);
    },
  );

  test(
    "Stop after the answer started unseen; sent again, it gets its answer and is saved once",
    { tag: TAG_CI },
    async ({ page }) => {
      test.setTimeout(90000);
      await openNewChat(page);
      await textbox(page).fill(`fast ${marker("before-stop")}`);
      await textbox(page).press("Enter");
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      const chatId = chatIdFromUrl(page);
      const submits = watchSubmits(page);
      const text = `long running 12 ${marker("stopped-started")}`;

      // The first try reaches the server, which saves it and starts the
      // answer; nothing of it reaches the page, and no later try gets
      // through.
      let tries = 0;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries === 1) {
          await route.fetch({ timeout: 2500 }).catch(() => undefined);
        }
        await route.abort("connectionreset");
      });
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect
        .poll(() => submits.length, { timeout: 15000 })
        .toBeGreaterThan(1);

      await page.getByTestId("chat-input-stop-generation").click();
      await expect(textbox(page)).toHaveValue(text);
      await page.unroute(SUBMIT);
      // The Stop reached the server and ended the answer there.
      await expect
        .poll(
          async () => {
            const response = await page.request.get(
              "/api/v1beta/me/generating",
            );
            const { chats } = (await response.json()) as {
              chats: { chat_id: string; state: string }[];
            };
            return chats.some(
              (chat) => chat.chat_id === chatId && chat.state === "running",
            );
          },
          { timeout: 15000 },
        )
        .toBe(false);

      // Sent again unchanged: the same message, now answered.
      await textbox(page).press("Enter");
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Complete!",
        { timeout: 45000 },
      );
      const last = submits.at(-1);
      expect(last?.clientMessageId).toBe(submits[0].clientMessageId);
      expect(last?.resend).toBe("1");
      await expectOneBubble(page, text);
      await expectSavedOnce(page, chatId, text);
    },
  );

  test(
    "text typed while a send waited goes after it; the returned send is saved once",
    { tag: TAG_CI },
    async ({ page }) => {
      test.setTimeout(60000);
      await openNewChat(page);
      await textbox(page).fill(`fast ${marker("before-typing")}`);
      await textbox(page).press("Enter");
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      const chatId = chatIdFromUrl(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("returned")}`;
      const typed = `fast ${marker("typed")}`;

      // The first try is saved on the server, its answer lost; every later
      // try is lost before the server, so the send gives up.
      let tries = 0;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries === 1) {
          await route.fetch().catch(() => undefined);
        }
        await route.abort("connectionreset");
      });
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(textbox(page)).toHaveValue("");
      // Typed while it waits; the give-up puts the send back in front.
      await textbox(page).fill(typed);
      await expect(textbox(page)).toHaveValue(`${text}\n${typed}`, {
        timeout: 40000,
      });
      await page.unroute(SUBMIT);

      // Sent: the returned text goes again as itself, with its id; the typed
      // text stays in the composer, to go next.
      const triesBefore = submits.length;
      await textbox(page).press("Enter");
      await expect(textbox(page)).toHaveValue(typed);
      await expect.poll(() => submits.length).toBe(triesBefore + 1);
      expect(submits.at(-1)?.clientMessageId).toBe(submits[0].clientMessageId);
      expect(submits.at(-1)?.resend).toBe("1");
      await expectOneBubble(page, text);
      await expectSavedOnce(page, chatId, text);

      // The chat shows the two answers the server holds, with no stand-in
      // left over from the send that went again.
      await expect(
        page.locator(
          '[data-testid="message-assistant"][data-message-id^="temp-"]',
        ),
      ).toHaveCount(0, { timeout: 15000 });
      await expect(page.getByTestId("message-assistant")).toHaveCount(2);
      await chatIsReadyToChat(page);
      await textbox(page).press("Enter");
      await expect(
        page.getByTestId("message-user").filter({ hasText: typed }),
      ).toHaveCount(1, { timeout: 30000 });
      await expectSavedOnce(page, chatId, typed);
    },
  );

  test(
    "a send that never gets through gives its text back after five tries",
    { tag: TAG_CI },
    async ({ page }) => {
      test.setTimeout(60000);
      await openNewChat(page);
      const submits = watchSubmits(page);
      const text = `fast ${marker("never")}`;

      // Online, but every try is lost before the server.
      await page.route(SUBMIT, (route: Route) =>
        route.abort("connectionreset"),
      );

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      // Sent: the composer clears, and the text comes back only at the end.
      await expect(textbox(page)).toHaveValue("");

      await expect(textbox(page)).toHaveValue(text, { timeout: 40000 });
      await expect(page.getByTestId("chat-send-error")).toBeVisible();
      await expect(
        page.getByTestId("message-user").filter({ hasText: text }),
      ).toHaveCount(0);

      expect(submits).toHaveLength(5);
      expect(submits.map((submit) => submit.resend)).toEqual([
        undefined,
        "1",
        "2",
        "3",
        "4",
      ]);
      expect(new Set(submits.map((s) => s.clientMessageId)).size).toBe(1);
      expect(await chatsHolding(page, text)).toEqual([]);
      await view.expectNoReload();
    },
  );

  test(
    "a gateway's error page is sent again; the server's own error is not",
    { tag: TAG_CI },
    async ({ page }) => {
      await openNewChat(page);
      const submits = watchSubmits(page);

      // A proxy in front of the server answers the first try with its page.
      const text = `fast ${marker("gateway")}`;
      let tries = 0;
      await page.route(SUBMIT, async (route: Route) => {
        tries += 1;
        if (tries === 1) {
          await route.fulfill({
            status: 502,
            contentType: "text/html",
            body: "<html><body><h1>502 Bad Gateway</h1></body></html>",
          });
        } else {
          await route.continue();
        }
      });
      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Quick response!",
        { timeout: 15000 },
      );
      await view.expectNoReload({ acrossRedirect: true });
      expect(submits).toHaveLength(2);
      expect(submits[1].resend).toBe("1");
      await expectSavedOnce(page, chatIdFromUrl(page), text);
      await chatIsReadyToChat(page, { expectAssistantResponse: true });
      await page.unroute(SUBMIT);

      // The server itself refuses (JSON): that is an answer, not sent again.
      const refused = `fast ${marker("refused")}`;
      const before = submits.length;
      await page.route(SUBMIT, (route: Route) =>
        route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "generation_lookup_unavailable" }),
        }),
      );
      await textbox(page).fill(refused);
      await textbox(page).press("Enter");
      await expect(page.getByTestId("chat-send-error")).toBeVisible({
        timeout: 10000,
      });
      // eslint-disable-next-line playwright/no-wait-for-timeout -- bounded absence window: outlasts the first resend's wait (immediate once online, then 1 s) to prove none goes out
      await page.waitForTimeout(3000);
      expect(submits.length - before, "not sent again").toBe(1);
    },
  );

  test(
    "a drop after the answer started resumes the answer and sends nothing again",
    { tag: TAG_CI },
    async ({ page }) => {
      test.setTimeout(90000);
      await setupStreamingRequestAbortHook(page);
      await openNewChat(page);
      const submits = watchSubmits(page);
      const resumes: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/api/v1beta/me/messages/resumestream")) {
          resumes.push(request.url());
        }
      });
      const text = `long running 8 ${marker("started")}`;

      const view = await watchView(page);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, {
        timeout: 15000,
      });
      await expect(page.getByText("Second 2 passed")).toBeVisible({
        timeout: 20000,
      });

      await abortActiveStreamingRequest(page);

      await expect(page.getByTestId("message-assistant").last()).toContainText(
        "Complete!",
        { timeout: 45000 },
      );
      await view.expectNoReload({ acrossRedirect: true });
      expect(submits, "the send went out once").toHaveLength(1);
      expect(resumes.length, "the answer was resumed").toBeGreaterThan(0);
      await expectSavedOnce(page, chatIdFromUrl(page), text);
    },
  );

  test(
    "a new chat sent again after the person moved on does not pull them back",
    { tag: TAG_CI },
    async ({ page, context }) => {
      test.setTimeout(60000);
      await openNewChat(page);
      const elsewhere = await sendFirstMessage(
        page,
        `fast ${marker("elsewhere")}`,
      );
      await chatIsReadyToChat(page, { expectAssistantResponse: true });

      // A new chat whose first send waits for the network.
      await page.goto("/");
      await chatIsReadyToChat(page);
      await selectMockModel(page);
      const text = `fast ${marker("moved-on")}`;
      const view = await watchView(page);
      await context.setOffline(true);
      await textbox(page).fill(text);
      await textbox(page).press("Enter");
      await expect(page.getByText(WAITING)).toBeVisible({ timeout: 10000 });

      // The person opens another chat in the sidebar, then the network returns.
      await ensureOpenSidebar(page);
      await page
        .getByRole("complementary")
        .locator(`a:has([data-chat-id="${elsewhere}"])`)
        .click();
      await expect(page).toHaveURL(new RegExp(`/chat/${elsewhere}`));
      await context.setOffline(false);

      // The send lands in a chat of its own; the person stays where they are.
      await expect
        .poll(async () => (await chatsHolding(page, text)).length, {
          timeout: 20000,
        })
        .toBe(1);
      // eslint-disable-next-line playwright/no-wait-for-timeout -- bounded absence window: the late chat_created must not pull the person back
      await page.waitForTimeout(2000);
      await expect(page).toHaveURL(new RegExp(`/chat/${elsewhere}`));
      const [created] = await chatsHolding(page, text);
      await expectSavedOnce(page, created, text);
      await view.expectNoReload();
    },
  );
});
