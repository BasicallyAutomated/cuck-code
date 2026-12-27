import { fixtureFile, ruleTester, typedRuleTester } from '../test-utils.ts';
import rule from './restricted-elements.ts';

const app = [{ scope: 'app' }];
const library = [{ scope: 'library' }];
const primitives = [{ scope: 'primitives' }];

ruleTester().run('restricted-elements', rule, {
  valid: [
    // Layout/text elements and components are fine everywhere.
    { code: 'const a = <div><span /><p /><ul><li /></ul><section /></div>;', options: app },
    { code: 'const a = <Button onClick={go} />;', options: app },
    { code: 'const a = <Menu.Item onClick={go} role="menuitem" tabIndex={0} />;', options: app },
    { code: 'const a = <div role="region" aria-label={label} />;', options: app },
    { code: 'const a = <h1 tabIndex={-1} />;', options: library },
    { code: 'const a = <div tabIndex="-1" onFocus={f} onScroll={s} />;', options: app },
    { code: 'const a = <h2 tabIndex={target ? -1 : undefined} />;', options: library },
    // Content elements belong to the library; interactive ones to the primitives.
    {
      code: 'const a = <><svg /><img alt="" /><h2 /><hr /><kbd /><table><tbody><tr><td /></tr></tbody></table></>;',
      options: library,
    },
    { code: 'const a = <><button onClick={go} /><a href="x" /><input /><label /><dialog /></>;', options: primitives },
    { code: 'const a = <div role="button" tabIndex={0} onKeyDown={k} contentEditable />;', options: primitives },
    // String-tag element factories are allowed inside the library…
    { code: "import { createElement } from 'react'; createElement('h2');", options: library },
    // …and DOM createElement / unrelated functions are not React element factories.
    { code: "const el = document.createElement('textarea');", options: app },
    { code: "function createElement(_t: string) {} createElement('button');", options: app },
    { code: "import { createElement } from 'react'; createElement(Button);", options: app },
    { code: "import { createElement as h } from 'react'; h('h2');", options: library },
    // String-valued tags render native elements; non-interactive ones follow the same rules as <div>.
    { code: 'const Tag = \'section\'; const a = <Tag role="region" />;', options: app },
    { code: "function Box({ as: Tag = 'div' }) { return <Tag />; }", options: library },
    { code: "const Tag = level === 1 ? 'h1' : 'h2'; const a = <Tag tabIndex={-1} />;", options: library },
    // Capitalised components are not resolved to strings.
    { code: 'const Item = memo(Row); const a = <Item onClick={go} role="option" />;', options: app },
    // Role / tabIndex through consts and casts are still static.
    { code: "const role = 'list'; const a = <ul role={role} />;", options: app },
    { code: "const a = <div role={'presentation' as const} />;", options: app },
    { code: 'const a = <div role={undefined} />;', options: app },
    // Spread objects are inspected only for what they statically contain.
    { code: "const a = <div {...{ id: 'x', role: 'group' }} />;", options: app },
    { code: 'const a = <div {...rest} />;', options: library },
  ],
  invalid: [
    {
      code: 'const a = <button />;',
      options: app,
      errors: [{ messageId: 'interactiveElement', data: { tag: 'button' } }],
    },
    {
      code: 'const a = <a href="/x" />;',
      options: library,
      errors: [{ messageId: 'interactiveElement', data: { tag: 'a' } }],
    },
    {
      code: 'const a = <><input /><select /><textarea /><form /><details><summary /></details><label /></>;',
      options: library,
      errors: 7,
    },
    {
      code: 'const a = <img alt="" />;',
      options: app,
      errors: [{ messageId: 'contentElement', data: { tag: 'img' } }],
    },
    { code: 'const a = <><svg /><h1 /><hr /><kbd /><table /><progress /><meter /></>;', options: app, errors: 7 },
    {
      code: 'const a = <div onClick={go} />;',
      options: app,
      errors: [{ messageId: 'interactionProp', data: { prop: 'onClick' } }],
    },
    { code: 'const a = <span onPointerDownCapture={go} onKeyUp={k} />;', options: library, errors: 2 },
    { code: 'const a = <div contentEditable />;', options: library, errors: [{ messageId: 'interactionProp' }] },
    { code: 'const a = <div tabIndex={0} />;', options: app, errors: [{ messageId: 'tabIndex' }] },
    { code: 'const a = <div tabIndex={i} />;', options: library, errors: [{ messageId: 'tabIndex' }] },
    {
      code: 'const a = <div role="button" />;',
      options: app,
      errors: [{ messageId: 'interactiveRole', data: { role: 'button' } }],
    },
    {
      code: "const a = <li role={open ? 'option' : undefined} />;",
      options: library,
      errors: [{ messageId: 'interactiveRole' }],
    },
    {
      code: "import React from 'react'; React.createElement('button');",
      options: app,
      errors: [{ messageId: 'stringTag' }],
    },
    {
      code: "import { jsx } from 'react/jsx-runtime'; jsx('div', {});",
      options: app,
      errors: [{ messageId: 'stringTag' }],
    },
    { code: "import * as R from 'react'; R.createElement(`hr`);", options: app, errors: [{ messageId: 'stringTag' }] },
    {
      code: "import { createElement as h } from 'react'; h('button', null);",
      options: app,
      errors: [{ messageId: 'stringTag' }],
    },
    {
      code: "import { jsx as _jsx } from 'react/jsx-runtime'; _jsx('a', {});",
      options: app,
      errors: [{ messageId: 'stringTag' }],
    },
    // A capitalised local holding a string is an intrinsic element (the polymorphic `as` pattern).
    {
      code: 'const Tag = \'button\'; const a = <Tag onClick={go} tabIndex={0} role="button" />;',
      options: app,
      errors: [
        { messageId: 'interactiveElement', data: { tag: 'button' } },
        { messageId: 'interactionProp' },
        { messageId: 'tabIndex' },
        { messageId: 'interactiveRole' },
      ],
    },
    {
      code: "function A(p) { const C = p.as ?? 'button'; return <C onClick={p.go} />; }",
      options: app,
      errors: [{ messageId: 'interactiveElement', data: { tag: 'button' } }, { messageId: 'interactionProp' }],
    },
    {
      code: "function Box({ as: Tag = 'a' }) { return <Tag />; }",
      options: library,
      errors: [{ messageId: 'interactiveElement', data: { tag: 'a' } }],
    },
    {
      code: "const Tag = 'img'; const a = <Tag />;",
      options: app,
      errors: [{ messageId: 'contentElement', data: { tag: 'img' } }],
    },
    // Roles must be statically known.
    {
      code: "const role = 'button'; const a = <div role={role} />;",
      options: app,
      errors: [{ messageId: 'interactiveRole', data: { role: 'button' } }],
    },
    { code: "const a = <div role={'button' as const} />;", options: app, errors: [{ messageId: 'interactiveRole' }] },
    { code: 'const a = <div role={r} />;', options: library, errors: [{ messageId: 'dynamicRole' }] },
    { code: 'function A(p) { return <div role={p.role} />; }', options: app, errors: [{ messageId: 'dynamicRole' }] },
    // Interaction props passed in a spread object literal (directly or through a const).
    {
      code: "const a = <div {...{ onClick: go, role: 'button', tabIndex: 0 }} />;",
      options: app,
      errors: [{ messageId: 'interactionProp' }, { messageId: 'interactiveRole' }, { messageId: 'tabIndex' }],
    },
    {
      code: 'const props = { onKeyDown: k }; const a = <span {...props} />;',
      options: library,
      errors: [{ messageId: 'interactionProp', data: { prop: 'onKeyDown' } }],
    },
  ],
});

typedRuleTester().run('restricted-elements (type-aware tabIndex)', rule, {
  valid: [
    {
      // A Heading-style pass-through typed `-1 | undefined` is a programmatic focus target, not interaction.
      code: 'export function H({ tabIndex }: { tabIndex?: -1 }) { return <h1 tabIndex={tabIndex} />; }',
      options: library,
    },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
  invalid: [
    {
      code: 'export function H({ tabIndex }: { tabIndex?: number }) { return <h1 tabIndex={tabIndex} />; }',
      options: library,
      errors: [{ messageId: 'tabIndex' }],
    },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
});

typedRuleTester().run('restricted-elements (type-aware tags and roles)', rule, {
  valid: [
    {
      code: "export function Box(p: { as?: 'div' | 'section' }) { const Tag = p.as ?? 'div'; return <Tag />; }",
      options: library,
    },
    { code: "export function L(p: { role?: 'list' | 'feed' }) { return <div role={p.role} />; }", options: library },
    { code: 'function Row() { return null; } export const a = <Row />;', options: app },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
  invalid: [
    {
      // Only the type knows the tag can be a <button>.
      code: "export function Box(p: { as: 'div' | 'button' }) { return <p.as />; }",
      options: library,
      errors: [{ messageId: 'interactiveElement', data: { tag: 'button' } }],
    },
    {
      code: 'export function Box(p: { as: string }) { const Tag = p.as; return <Tag />; }',
      options: library,
      errors: [{ messageId: 'dynamicTag' }],
    },
    {
      code: "export function L(p: { role: 'list' | 'option' }) { return <div role={p.role} />; }",
      options: library,
      errors: [{ messageId: 'interactiveRole', data: { role: 'option' } }],
    },
    {
      code: 'export function L(p: { role: string }) { return <div role={p.role} />; }',
      options: library,
      errors: [{ messageId: 'dynamicRole' }],
    },
  ].map((testCase) => ({ ...testCase, filename: fixtureFile() })),
});
