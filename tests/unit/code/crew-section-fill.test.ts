import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/features/code/code.module.css'), 'utf8');

function rule(selector: string): string {
  const match = new RegExp(`\\n\\s*${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`no ${selector} rule`);
  return match[1] ?? '';
}

describe('the crew and supervisor section fills its tab', () => {
  it('.section grows in its flex column and keeps min-block-size: 0', () => {
    const body = rule('.section');
    expect(body, '.section must grow in its flex column').toMatch(/flex:\s*1 1 auto|flex-grow:\s*[1-9]/);
    expect(body).toMatch(/min-block-size:\s*0/);
  });
});
