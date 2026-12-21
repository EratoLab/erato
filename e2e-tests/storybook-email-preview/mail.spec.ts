import { expect, test } from "@playwright/test";

for (const story of ["outlook-message", "email-message", "email-thread"]) {
  test(`${story} isolates HTML and makes no tracking requests`, async ({
    page,
  }) => {
    const requests: string[] = [];
    await page.route("https://tracker.invalid/**", async (route) => {
      requests.push(route.request().url());
      await route.abort();
    });
    await page.goto(
      `/iframe.html?id=ui-filepreviewmodal--${story}&viewMode=story`,
    );
    const frame = page.locator("iframe[sandbox]");
    await expect(frame).toHaveAttribute("sandbox", "");
    await expect(
      frame.contentFrame().getByText("Project update"),
    ).toBeVisible();
    await expect(frame.contentFrame().getByText("script ran")).toHaveCount(0);
    expect(requests).toEqual([]);
  });
}

test("unsupported items keep the original download", async ({ page }) => {
  await page.goto(
    "/iframe.html?id=ui-filepreviewmodal--outlook-appointment&viewMode=story",
  );
  await expect(
    page.getByText(/Outlook item type is not supported/),
  ).toBeVisible();
  const original = page
    .context()
    .waitForEvent("request", (r) => r.url().endsWith("/mail/appointment.msg"));
  await page.getByRole("button", { name: "Download File" }).click();
  expect((await original).isNavigationRequest()).toBe(true);
});
