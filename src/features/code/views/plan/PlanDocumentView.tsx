/**
 * The whole plan, as the planner wrote it (2026-11-26): what it is for, the decisions with their reasons, each step with the files it touches and how it is
 * checked, the risks, the assumptions and what is not known yet. Shown in the Plan tab above the actions.
 */
import type { ReactNode } from 'react';
import type { CodePlanDocument } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Heading, Stack, Text } from '@cuckcode/ui';

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Stack gap="1">
      <Heading level={4} size="sm">
        {title}
      </Heading>
      {children}
    </Stack>
  );
}

function Lines({ items }: { readonly items: readonly string[] }) {
  return (
    <ul>
      {items.map((item, index) => (
        <li key={`${String(index)}:${item.slice(0, 24)}`}>
          <Text size="sm">{item}</Text>
        </li>
      ))}
    </ul>
  );
}

export function PlanDocumentView({ document }: { readonly document: CodePlanDocument }) {
  const t = useCopy();
  return (
    <Stack gap="3">
      {document.context.trim() === '' ? null : (
        <Section title={t('code.plan.review.sections.context')}>
          <Text size="sm">{document.context}</Text>
        </Section>
      )}
      {document.decisions.length === 0 ? null : (
        <Section title={t('code.plan.review.sections.decisions')}>
          <ul>
            {document.decisions.map((decision, index) => (
              <li key={`${String(index)}:${decision.text.slice(0, 24)}`}>
                <Text size="sm">{decision.text}</Text>
                {decision.reason.trim() === '' ? null : (
                  <Text size="sm" tone="muted">
                    {t('code.plan.review.because', { reason: decision.reason })}
                  </Text>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t('code.plan.review.sections.steps')}>
        <ol>
          {document.steps.map((step) => (
            <li key={step.id}>
              <Text size="sm" weight="semibold">
                {t('code.plan.review.step', { id: step.id, title: step.title })}
              </Text>
              {step.files.length === 0 ? null : (
                <Text size="sm" tone="muted">
                  {t('code.plan.review.files', { files: step.files.map((file) => file.path).join(', ') })}
                </Text>
              )}
              {step.check.trim() === '' ? null : (
                <Text size="sm" tone="muted">
                  {t('code.plan.review.checkedBy', { check: step.check })}
                </Text>
              )}
            </li>
          ))}
        </ol>
      </Section>
      {document.risks.length === 0 ? null : (
        <Section title={t('code.plan.review.sections.risks')}>
          <Lines items={document.risks} />
        </Section>
      )}
      {document.assumptions.length === 0 ? null : (
        <Section title={t('code.plan.review.assumptions')}>
          <Lines items={document.assumptions} />
        </Section>
      )}
      {document.knownUnknowns.length === 0 ? null : (
        <Section title={t('code.plan.review.knownUnknowns')}>
          <Lines items={document.knownUnknowns} />
        </Section>
      )}
    </Stack>
  );
}
