/**
 * Modal: the Escape / backdrop / Close rules of each dismiss mode, focus in and back, the inert background, the
 * blocking queue (declarative `required` modals and imperative ones, by priority, a `key` replacing its
 * predecessor), every preset of `useModal().open`, and the agent policy (a required modal refused).
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ModalDismiss } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { Text } from '../Text/Text.tsx';
import { Modal } from './Modal.tsx';
import { ModalHost } from './ModalHost.tsx';
import { modal, ModalPolicyError } from './api.ts';
import { getModalEntries, settleModal } from './store.ts';

afterEach(() => {
  for (const entry of getModalEntries()) settleModal(entry.id, entry.config.dismissValue);
  cleanup();
});

const title = t('gallery.overlayPlayground.modal.title');
const open = t('gallery.overlayPlayground.modal.open');
const publish = t('gallery.overlayPlayground.modal.publish');

function Harness({ dismiss }: { readonly dismiss: ModalDismiss }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Text>{t('gallery.overlayPlayground.title')}</Text>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {open}
      </Button>
      <Modal
        open={isOpen}
        onOpenChange={setOpen}
        title={title}
        dismiss={dismiss}
        footer={
          <Button
            onClick={() => {
              setOpen(false);
            }}
          >
            {publish}
          </Button>
        }
      />
    </>
  );
}

const close = t('ui.dialog.close');

describe('Modal dismiss modes', () => {
  it('any: Escape closes it and focus returns to the opener; it has Close', async () => {
    const user = userEvent.setup();
    render(<Harness dismiss="any" />);
    await user.click(screen.getByRole('button', { name: open }));
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(dialog).toHaveAttribute('data-ui', 'modal');
    expect(screen.getByRole('button', { name: close })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: open })).toHaveFocus();
  });

  it('explicit: Escape does not close it; Close does', async () => {
    const user = userEvent.setup();
    render(<Harness dismiss="explicit" />);
    await user.click(screen.getByRole('button', { name: open }));
    await screen.findByRole('dialog', { name: title });
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: close }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('required: an alert dialog with no Close; Escape does nothing; only its action closes it', async () => {
    const user = userEvent.setup();
    render(<Harness dismiss="required" />);
    await user.click(screen.getByRole('button', { name: open }));
    const dialog = await screen.findByRole('alertdialog', { name: title });
    expect(screen.queryByRole('button', { name: close })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: publish }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });

  it('makes the page behind inert while it is open', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness dismiss="any" />);
    await user.click(screen.getByRole('button', { name: open }));
    await screen.findByRole('dialog', { name: title });
    await waitFor(() => {
      expect(container.closest('[inert]') ?? container.querySelector('[inert]')).not.toBeNull();
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.querySelector('[inert]')).toBeNull();
    });
  });

  it('two required modals never stack: the second shows when the first is answered', async () => {
    const user = userEvent.setup();
    const second = t('gallery.overlayPlayground.presets.alertTitle');
    function Two() {
      const [first, setFirst] = useState(true);
      const [next, setNext] = useState(true);
      return (
        <>
          <Modal
            open={first}
            onOpenChange={setFirst}
            title={title}
            dismiss="required"
            footer={
              <Button
                onClick={() => {
                  setFirst(false);
                }}
              >
                {publish}
              </Button>
            }
          />
          <Modal open={next} onOpenChange={setNext} title={second} dismiss="required" />
        </>
      );
    }
    render(<Two />);
    expect(await screen.findByRole('alertdialog', { name: title })).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog', { name: second })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: publish }));
    expect(await screen.findByRole('alertdialog', { name: second })).toBeInTheDocument();
  });
});

describe('modal.open', () => {
  it('decision: required; resolves with the chosen value', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    let answer: Promise<string> = Promise.resolve('');
    act(() => {
      answer = modal.open('decision', {
        title: t('gallery.overlayPlayground.presets.decisionTitle'),
        choices: [
          { value: 'local', label: t('gallery.overlayPlayground.presets.keepLocal') },
          { value: 'sync', label: t('gallery.overlayPlayground.presets.sync') },
        ],
      });
    });
    const dialog = await screen.findByRole('alertdialog', {
      name: t('gallery.overlayPlayground.presets.decisionTitle'),
    });
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('gallery.overlayPlayground.presets.sync') }));
    await expect(answer).resolves.toBe('sync');
  });

  it('queues by priority: a critical alert asked while another waits shows next', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    const ack = t('ui.modal.acknowledge');
    const results: string[] = [];
    act(() => {
      void modal
        .open({
          title,
          actions: [{ id: 'ok', label: publish, value: 'first' }],
          dismissValue: 'first',
        })
        .then((value) => results.push(value));
      void modal
        .open({
          title: t('gallery.overlayPlayground.presets.formTitle'),
          actions: [{ id: 'ok', label: publish, value: 'normal' }],
          dismissValue: 'normal',
        })
        .then((value) => results.push(value));
      void modal
        .open('critical-alert', {
          title: t('gallery.overlayPlayground.presets.alertTitle'),
          description: t('gallery.overlayPlayground.presets.alertDescription'),
        })
        .then((value) => results.push(value));
    });
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: publish }));
    // The critical alert (loaded with the presets chunk) jumps the normal one.
    expect(
      await screen.findByRole('alertdialog', { name: t('gallery.overlayPlayground.presets.alertTitle') }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: ack }));
    expect(
      await screen.findByRole('dialog', { name: t('gallery.overlayPlayground.presets.formTitle') }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: publish }));
    await waitFor(() => {
      expect(results).toEqual(['first', 'acknowledged', 'normal']);
    });
  });

  it('terms: Accept waits for the agreement box', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = modal.open('terms', {
        title: t('gallery.overlayPlayground.presets.termsTitle'),
        document: <Text>{t('gallery.overlayPlayground.presets.termsBody')}</Text>,
        agreeLabel: t('gallery.overlayPlayground.presets.termsAgree'),
      });
    });
    const accept = await screen.findByRole('button', { name: t('ui.modal.accept') });
    expect(accept).toBeDisabled();
    await user.click(await screen.findByRole('checkbox', { name: t('gallery.overlayPlayground.presets.termsAgree') }));
    expect(accept).toBeEnabled();
    await user.click(accept);
    await expect(answer).resolves.toBe(true);
  });

  it('destructive-typed: the danger action waits for the exact phrase; Cancel is focused and answers false', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    const confirmLabel = t('gallery.overlayPlayground.presets.typedConfirm');
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = modal.open('destructive-typed', {
        title: t('gallery.overlayPlayground.presets.typedTitle'),
        phrase: 'Atlas',
        fieldLabel: t('gallery.overlayPlayground.presets.typedField'),
        confirmLabel,
      });
    });
    const confirm = await screen.findByRole('button', { name: confirmLabel });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('ui.confirm.cancel') })).toHaveFocus();
    });
    const field = await screen.findByRole('textbox', { name: t('gallery.overlayPlayground.presets.typedField') });
    await user.type(field, 'Atla');
    expect(confirm).toBeDisabled();
    await user.type(field, 's');
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await expect(answer).resolves.toBe(true);
  });

  it('reauth: an empty password is a field error; a filled one resolves it', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    let answer: Promise<{ readonly password: string } | null> = Promise.resolve(null);
    act(() => {
      answer = modal.open('reauth', {});
    });
    const confirm = await screen.findByRole('button', { name: t('ui.reauthDialog.confirm') });
    await user.click(confirm);
    expect(await screen.findAllByText(t('ui.reauthDialog.passwordRequired'))).not.toHaveLength(0);
    await user.type(screen.getByLabelText(t('ui.reauthDialog.password')), 'hunter2');
    await user.click(confirm);
    await expect(answer).resolves.toEqual({ password: 'hunter2' });
  });

  it('blocking-form: required fields are checked; the values resolve it', async () => {
    const user = userEvent.setup();
    render(<ModalHost />);
    const name = t('gallery.overlayPlayground.presets.formName');
    const submit = t('gallery.overlayPlayground.presets.formSubmit');
    let answer: Promise<Readonly<Record<string, string>> | null> = Promise.resolve(null);
    act(() => {
      answer = modal.open('blocking-form', {
        title: t('gallery.overlayPlayground.presets.formTitle'),
        fields: [{ key: 'name', label: name, required: t('gallery.overlayPlayground.presets.formNameRequired') }],
        submitLabel: submit,
      });
    });
    expect(
      await screen.findByRole('alertdialog', { name: t('gallery.overlayPlayground.presets.formTitle') }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: submit }));
    expect(await screen.findAllByText(t('gallery.overlayPlayground.presets.formNameRequired'))).not.toHaveLength(0);
    await user.type(screen.getByRole('textbox', { name }), 'Atlas');
    await user.click(screen.getByRole('button', { name: submit }));
    await expect(answer).resolves.toEqual({ name: 'Atlas' });
  });

  it('refuses an agent’s required modal unless the policy allows it; a user’s goes through', async () => {
    render(<ModalHost />);
    const config = {
      title,
      actions: [{ id: 'ok', label: publish, value: true }],
      dismiss: 'required' as const,
      dismissValue: false,
    };
    await expect(modal.open(config, { origin: 'agent' })).rejects.toBeInstanceOf(ModalPolicyError);
    let allowed: Promise<boolean> = Promise.resolve(false);
    act(() => {
      allowed = modal.open(config, { origin: 'agent', allowAgentRequired: true });
    });
    await userEvent.setup().click(await screen.findByRole('button', { name: publish }));
    await expect(allowed).resolves.toBe(true);
    // An explicit (dismissable) modal from an agent is fine.
    let explicit: Promise<boolean> = Promise.resolve(true);
    act(() => {
      explicit = modal.open({ ...config, dismiss: 'explicit' }, { origin: 'agent' });
    });
    await userEvent.setup().click(await screen.findByRole('button', { name: close }));
    await expect(explicit).resolves.toBe(false);
  });
});
