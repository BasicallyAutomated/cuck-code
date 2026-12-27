import { describe, expect, it } from 'vitest';
import { EXTERNAL_URL_SCHEMES, MAILTO_ALLOWED_PARAMS } from '../../../config/app.config.ts';
import * as kit from '../../../packages/ui/src/lib/url-policy.ts';

describe('the kit URL policy', () => {
  it("is the app's own (the app's config is shared with Rust; the kit holds a copy it cannot import)", () => {
    expect([...kit.EXTERNAL_URL_SCHEMES]).toEqual([...EXTERNAL_URL_SCHEMES]);
    expect([...kit.MAILTO_ALLOWED_PARAMS]).toEqual([...MAILTO_ALLOWED_PARAMS]);
  });
});
