import * as React from 'react';
import { Alert, Badge, Button, Flex, Tooltip, Typography } from '@strapi/design-system';
import { Duplicate, Files } from '@strapi/icons';
import { useIntl } from 'react-intl';
import {
  useComponentCopier,
  type EditViewPanelProps,
} from '../hooks/useComponentCopier';
import { getTranslation } from '../utils/getTranslation';
import { CopyModal } from './CopyModal';
import { PasteModal } from './PasteModal';

export interface PanelDescription {
  title: string;
  content: React.ReactNode;
}

function ComponentCopierPanelContent(props: EditViewPanelProps) {
  const { formatMessage } = useIntl();
  const copier = useComponentCopier({ panelProps: props });
  const {
    state,
    copyAvailability,
    pasteAvailability,
    pasteDisabledMessage,
    openCopyModal,
    openPasteModal,
    pasteLatest,
  } = copier;

  const copyDisabled = !copyAvailability.canCopy || state.busy !== 'idle';
  const latestClip = state.history[0] ?? null;

  const copyButton = (
    <Button
      fullWidth
      variant="secondary"
      startIcon={<Duplicate />}
      disabled={copyDisabled}
      onClick={openCopyModal}
    >
      {formatMessage({
        id: getTranslation('panel.copyButton'),
        defaultMessage: 'Copy Component…',
      })}
    </Button>
  );

  return (
    <Flex direction="column" alignItems="stretch" gap={2} width="100%">
      {!copyAvailability.canCopy && copyAvailability.disabledReason === 'CREATING_ENTRY' ? (
        <Tooltip
          label={formatMessage({
            id: getTranslation('panel.creatingEntryTooltip'),
            defaultMessage: 'Save this entry first before copying components from it.',
          })}
        >
          <span>{copyButton}</span>
        </Tooltip>
      ) : (
        copyButton
      )}

      <Button
        fullWidth
        variant="secondary"
        startIcon={<Files />}
        onClick={() => openPasteModal()}
      >
        <Flex gap={2} alignItems="center" justifyContent="center">
          <span>
            {formatMessage({
              id: getTranslation('panel.pasteButton'),
              defaultMessage: 'Paste / Clipboard…',
            })}
          </span>
          {state.history.length > 0 && <Badge>{state.history.length}</Badge>}
        </Flex>
      </Button>

      <Button
        fullWidth
        variant="tertiary"
        disabled={!latestClip || !pasteAvailability.canPaste || state.busy !== 'idle'}
        onClick={() => void pasteLatest()}
      >
        {formatMessage({
          id: getTranslation('panel.pasteLatestButton'),
          defaultMessage: 'Paste Latest',
        })}
      </Button>

      {!pasteAvailability.canPaste && pasteDisabledMessage && (
        <Typography variant="pi" textColor="neutral600" role="status">
          {pasteDisabledMessage}
        </Typography>
      )}

      <Typography variant="pi" textColor="neutral600">
        {formatMessage(
          {
            id: getTranslation('panel.historyCount'),
            defaultMessage:
              '{count, plural, =0 {Empty clipboard} one {1 item in clipboard} other {# items in clipboard}}',
          },
          { count: state.history.length },
        )}
      </Typography>

      {state.lastWarnings.length > 0 && (
        <Alert
          variant="default"
          title={formatMessage({
            id: getTranslation('panel.warningsTitle'),
            defaultMessage: 'Completed with warnings',
          })}
        >
          {state.lastWarnings.map((warning, idx) => (
            <Typography
              key={`${warning.code}-${idx}`}
              tag="span"
              variant="pi"
              style={{ display: 'block' }}
            >
              {warning.message}
            </Typography>
          ))}
        </Alert>
      )}

      {state.modal === 'copy' && <CopyModal copier={copier} />}
      {state.modal === 'paste' && <PasteModal copier={copier} />}
    </Flex>
  );
}

/**
 * Strapi v5 official `contentManager.apis.addEditViewSidePanel` DescriptionComponent.
 * Returns `{ title, content }` for the right sidebar panel (Variant A).
 */
export const ComponentCopierPanel = (props: EditViewPanelProps): PanelDescription => {
  const { formatMessage } = useIntl();

  return {
    title: formatMessage({
      id: getTranslation('panel.title'),
      defaultMessage: 'Component Copier',
    }),
    content: <ComponentCopierPanelContent {...props} />,
  };
};
