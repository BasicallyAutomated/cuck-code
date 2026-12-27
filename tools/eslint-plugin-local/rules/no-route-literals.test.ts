import { ROUTE_SEGMENTS } from '../../../src/app/route-paths.ts';
import { ruleTester } from '../test-utils.ts';
import rule from './no-route-literals.ts';

ruleTester().run('no-route-literals (registry from src/app/route-paths.ts)', rule, {
  valid: [
    "const p = paths.route('chat');",
    "const id: RouteId = 'chat';",
    "const k = t('shell.routes.chat');",
    "const a = '/v1/conversations';",
    "const b = '/chatter';",
    "const c = { kind: 'settings' };",
    'const d = `/${ROUTE_SEGMENTS.chat}/${id}`;',
    "import x from '/chat';",
  ],
  invalid: [
    ...Object.values(ROUTE_SEGMENTS).map((segment) => ({
      code: `const p = '/${segment}';`,
      errors: [{ messageId: 'path', data: { text: `/${segment}` } }],
    })),
    { code: "const p = '/chat/abc';", errors: 1 },
    { code: "const p = '/settings?tab=general';", errors: 1 },
    { code: 'const p = `/chat/${id}`;', errors: 1 },
    { code: "if (location.pathname === '/settings') go();", errors: 1 },
    { code: 'const a = <Link to="chat" />;', errors: 1 },
    { code: "const a = <NavItem to={wide ? 'chat' : '/chat'} />;", errors: 2 },
    { code: "const r = [{ path: 'settings', lazy }];", errors: 1 },
    { code: "navigate('settings');", errors: 1 },
    { code: "const m = useMatch('__gallery');", errors: 1 },
  ],
});

ruleTester().run('no-route-literals (explicit segments)', rule, {
  valid: [{ code: "const p = '/chat';", options: [{ segments: ['docs'] }] }],
  invalid: [
    { code: "const p = '/docs/intro';", options: [{ segments: ['docs'] }], errors: 1 },
    { code: "const p = '/docs?sort=new';", options: [{ segments: ['docs'] }], errors: 1 },
    { code: "const r = [{ path: 'docs', lazy }];", options: [{ segments: ['docs'] }], errors: 1 },
  ],
});
