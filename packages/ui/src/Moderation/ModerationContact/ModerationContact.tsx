/** ModerationContact — who reviews reports: a line of text, the team's address as a mail link, the guidelines. */
import type { ModerationContactProps } from '../../types.ts';
import { Inline } from '../../Inline/Inline.tsx';
import { Link } from '../../Link/Link.tsx';
import { Text } from '../../Text/Text.tsx';

export function ModerationContact({ text, email, emailLabel, guidelinesUrl, guidelinesLabel }: ModerationContactProps) {
  return (
    <div data-ui="moderation-contact">
      <Inline gap="2" wrap align="baseline">
        <Text size="sm" tone="muted">
          {text}
        </Text>
        <Text size="sm" as="span">
          <Link to={`mailto:${email}`} external>
            {emailLabel}
          </Link>
        </Text>
        {guidelinesUrl === undefined || guidelinesLabel === undefined ? null : (
          <Text size="sm" as="span">
            <Link to={guidelinesUrl} external>
              {guidelinesLabel}
            </Link>
          </Text>
        )}
      </Inline>
    </div>
  );
}
