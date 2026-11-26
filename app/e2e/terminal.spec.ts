import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createTestClient, http } from "viem";
import { mkdir } from "node:fs/promises";

const testChain = createTestClient({
  mode: "anvil",
  transport: http(`http://127.0.0.1:${process.env.TENOR_E2E_RPC_PORT ?? "39545"}`),
});
let checkpoint: `0x${string}`;
test.beforeEach(async () => {
  checkpoint = await testChain.snapshot();
});
test.afterEach(async () => {
  await testChain.revert({ id: checkpoint });
});

const shots = process.env.TENOR_SCREENSHOTS;

async function audit(page: Page, name: string) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = result.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(
    serious.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
  ).toEqual([]);
  if (shots)
    await page.screenshot({
      path: `${shots}/${test.info().project.name}-${name}.png`,
      fullPage: true,
    });
}

async function useAccount(page: Page, index: number) {
  const disconnect = page.getByRole("button", { name: "Disconnect" });
  if (await disconnect.isVisible()) await disconnect.click();
  const top = page.locator(".workspace-topbar");
  await top.getByRole("combobox").click();
  await page.getByRole("option", { name: `Development account ${index}` }).click();
  await top.getByRole("button", { name: "Use account" }).click();
  await expect(top.getByText("Test key registered")).toBeVisible();
}

async function status(page: Page, text: string | RegExp) {
  await expect(page.getByRole("status").filter({ hasText: text })).toBeVisible({ timeout: 60_000 });
}

async function nav(page: Page, label: string) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: label })
    .click();
}

test("issue, trade, exercise and audit a physically settled call on the local devnet", async ({
  page,
}) => {
  if (shots) await mkdir(shots, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await expect(page.getByRole("tab", { name: "Local devnet" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("heading", { name: "No live option series" })).toBeVisible();
  await audit(page, "chain-empty");

  // Writer: claim test tokens, deposit collateral, create a series and write two calls.
  await useAccount(page, 1);
  await nav(page, "Collateral");
  await page.getByRole("button", { name: /^Get 10 tWETH$/ }).click();
  await status(page, "Received 10 tWETH.");
  await page.getByLabel("Amount").fill("5");
  await page.getByRole("button", { name: "Deposit", exact: true }).click();
  await status(page, "Deposited.");
  await expect(page.getByRole("row", { name: /tWETH/ })).toContainText("5");
  await audit(page, "collateral");

  await nav(page, "Issue");
  await page.getByLabel(/Strike price/).fill("2000");
  await expect(page.getByText("New series")).toBeVisible();
  await page.getByRole("button", { name: "Create series" }).click();
  await status(page, "Series created.");
  await page.getByLabel("Quantity").fill("2");
  await expect(page.getByText("Collateral locked")).toBeVisible();
  await page.getByRole("button", { name: "Lock collateral and write" }).click();
  await status(page, "Written.");
  await audit(page, "issue");

  // Sell the written calls on the order book (resale of held longs, signed off chain).
  await nav(page, "Options chain");
  await expect(page.getByRole("row", { name: /2,000/ })).toBeVisible();
  await audit(page, "chain");
  await page.getByRole("button", { name: "Trade 2,000 call" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/tWETH 2,000 tUSDC Call/);
  await page.getByRole("tab", { name: "Sell options" }).click();
  await page.getByRole("switch", { name: /Issue new options/ }).uncheck();
  await page.getByLabel("Quantity", { exact: true }).fill("2");
  await page.getByLabel("Premium per option").fill("50");
  await expect(page.getByRole("img", { name: /Payoff at expiry/ })).toBeVisible();
  await page.getByRole("button", { name: "Sign and place order" }).click();
  await status(page, "Order signed and published");
  await expect(page.getByRole("region", { name: "Asks" })).toContainText("50 tUSDC");
  await audit(page, "trade");

  // Buyer: fund premium and strike, buy one call, then exercise it physically.
  await useAccount(page, 2);
  await nav(page, "Collateral");
  await page.getByRole("button", { name: /^Get 50,000 tUSDC$/ }).click();
  await status(page, "Received 50,000 tUSDC.");
  await page.getByRole("combobox", { name: "Token" }).click();
  await page.getByRole("option", { name: "tUSDC" }).click();
  await page.getByLabel("Amount").fill("10000");
  await page.getByRole("button", { name: "Deposit", exact: true }).click();
  await status(page, "Deposited.");

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Call/);
  await page
    .getByRole("region", { name: "Asks" })
    .getByRole("button", { name: "Buy from this order" })
    .click();
  await page.getByLabel("Quantity to fill").fill("1");
  await expect(page.getByText("You pay", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign and buy" }).click();
  await status(page, "Filled.");

  await nav(page, "Portfolio");
  const row = page.getByRole("row", { name: /tWETH 2,000 tUSDC Call/ });
  await expect(row).toContainText("1");
  await expect(page.getByRole("img", { name: /Value at expiry/ })).toBeVisible();
  await audit(page, "portfolio");
  await row.getByRole("button", { name: "Exercise" }).click();
  await expect(page.getByText("2,000 tUSDC", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign and exercise" }).click();
  await status(page, "Exercise options: done.");
  await expect(page.getByRole("heading", { name: "No positions yet" })).toBeVisible();

  await nav(page, "Records");
  await expect(page.getByRole("cell", { name: "Exercised" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("cell", { name: "Order filled" })).toBeVisible();
  await expect(page.getByText(/paid 2,000 tUSDC · received 1 tWETH/)).toBeVisible();
  await audit(page, "records");

  await page.emulateMedia({ colorScheme: "dark" });
  await nav(page, "Options chain");
  await audit(page, "chain-dark");
  expect(errors).toEqual([]);
});
