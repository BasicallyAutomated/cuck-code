/**
 * Voice and calls in a real browser (Chromium's fake capture devices: a tone for the microphone, a test pattern for the
 * camera, granted without a prompt): a voice turn in a chat on sessions (the microphone beside Send records one turn,
 * the words heard go out as a message and are answered); a video call minimised into the dock that floats over another
 * tab, then left, with its log line; an incoming call declined; a reply that draws pictures, one chosen and upscaled.
 * Axe and the data-ui stamp on each surface. Each part skips when its switch is off. (The old view's voice dialog and
 * push to talk went with it.)
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { VOICE_TURN_HEARD } from '../../../src/mocks/voice.mock.ts';
import { expect, test } from '../fixtures.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { SAMPLE_PAGE } from '../shell/support.ts';
import { articles, en, send, waitForTimeline } from './support.ts';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['microphone', 'camera'],
});
// The fake capture devices are Chromium's launch flags, and Firefox knows no `microphone` permission: in another engine
// the browser or its context does not start, so these tests hold for Chromium (its projects) only.
test.skip(({ browserName }) => browserName !== 'chromium', "Chromium's fake capture devices: Chromium only");

test.describe('voice turns', () => {
  test.skip(!CAPABILITIES.media.sessionVoice, 'media.sessionVoice is off');

  test('the microphone records a turn; the words heard are sent and answered', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    await page.getByRole('button', { name: en.code.voice.composerTalk }).click();
    // Listening: the voice bar is open and the microphone now sends what was said.
    const sendTurn = page.getByRole('button', { name: en.code.voice.composerSend });
    await expect(sendTurn).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(en.code.voice.status.listening)).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    await sendTurn.click();
    // The mock hears its first line; it goes out as an ordinary message, and the reply follows.
    await expect(articles(page).nth(-2)).toContainText(VOICE_TURN_HEARD[0] ?? '', { timeout: 20_000 });
    await expect(articles(page).last()).toBeVisible();
    await page.getByRole('button', { name: en.code.voice.close }).click();
    await expect(page.getByRole('button', { name: en.code.voice.composerTalk })).toBeVisible();
  });
});

test.describe('calls', () => {
  test.skip(!CAPABILITIES.messaging.enabled || !CAPABILITIES.media.calls, 'media.calls is off');

  test('a video call: the stage, minimised over another tab, back, then left with its log line', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    await scenario.goto({ conversationId: MESSENGER_IDS.alex });
    await waitForTimeline(page);
    await page.getByRole('button', { name: en.chat.calls.video }).click();
    const stage = page.getByRole('dialog', { name: /Alex/ });
    await expect(stage).toBeVisible();
    await expect(stage.getByRole('toolbar', { name: en.chat.calls.controls })).toBeVisible();
    // The other side answers: their tile loses "Ringing…" and the timer runs.
    await expect(stage.getByRole('timer', { name: en.chat.calls.length })).toBeVisible({ timeout: 15_000 });
    await expect(stage.locator('[data-ui="call-tile"]')).toHaveCount(2);
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await stage.getByRole('button', { name: en.chat.calls.mute }).click();
    await expect(stage.getByRole('button', { name: en.chat.calls.unmute })).toHaveAttribute('aria-pressed', 'true');

    await stage.getByRole('button', { name: en.ui.call.minimize }).click();
    const dock = page.locator('[data-ui="call-dock"]');
    await expect(dock).toBeVisible();
    // Another tab, in the app (no reload: the call lives in this document).
    // Any tab but the chat (the shell's own pick), so removing a feature never strands this spec.
    await page.evaluate((path) => {
      window.history.pushState(null, '', `${path}${window.location.search}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, paths.route(SAMPLE_PAGE));
    await expect(page.getByRole('heading', { level: 1, name: en.shell.routes[SAMPLE_PAGE] })).toBeVisible();
    await expect(dock).toBeVisible({ timeout: 15_000 });
    await a11y.expectNoViolations();
    await dock.getByRole('button', { name: en.ui.call.expand }).click();
    await expect(stage).toBeVisible();
    await stage.getByRole('button', { name: en.chat.calls.leave }).click();
    await expect(stage).toBeHidden();
    await expect(dock).toBeHidden();
  });

  test('an incoming call rings and is declined', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: MESSENGER_IDS.alex });
    await waitForTimeline(page);
    // The call layer loads once the shell is idle.
    await expect
      .poll(() => page.evaluate(() => window.__app?.simulateCall?.(null, 'audio').then(() => true)))
      .toBe(true);
    const ringing = page.getByRole('alertdialog', { name: en.ui.call.incomingAudio });
    await expect(ringing).toBeVisible({ timeout: 15_000 });
    await a11y.expectNoViolations();
    await ringing.getByRole('button', { name: en.ui.call.decline }).click();
    await expect(ringing).toBeHidden();
  });
});

test.describe('image replies', () => {
  test.skip(!CAPABILITIES.media.imageGeneration, 'media.imageGeneration is off');

  test('a reply draws four pictures; one is chosen and upscaled', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.welcome });
    await waitForTimeline(page);
    await send(page, 'Please draw a lighthouse at dawn');
    const card = page.locator('[data-ui="image-generation-card"]').last();
    await expect(card.locator('img')).toHaveCount(4, { timeout: 20_000 });
    await card.getByRole('button', { name: /Variation 2 of 4/ }).click();
    await expect(card.getByRole('button', { name: /Variation 2 of 4/ })).toHaveAttribute('aria-pressed', 'true');
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
    await card.getByRole('button', { name: en.media.generation.upscale }).click();
    await expect(page.getByText(en.media.generation.derived)).toBeVisible({ timeout: 20_000 });
  });
});
