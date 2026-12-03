import React from 'react';
import { useIntl } from 'react-intl';
import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Flex,
  Tooltip,
  Typography,
} from '@strapi/design-system';
import { Download, Duplicate, ExclamationMarkCircle } from '@strapi/icons';
import { useComponentCopier } from '../hooks/useComponentCopier';
import enMessages from '../translations/en.json';
import { getTrad } from '../utils/trad';
import { CopyComponentModal } from './CopyComponentModal';
import { PasteComponentModal } from './PasteComponentModal';

export const ComponentCopierPanel: React.FC = () => {
  const { formatMessage } = useIntl();
  const copier = useComponentCopier();

  const copyDisabledTooltip = formatMessage({
    id: getTrad('panel.copyDisabledTooltip'),
    defaultMessage: enMessages['panel.copyDisabledTooltip'],
  });

  const copyButton = (
    <Button
      variant="secondary"
      fullWidth
      startIcon={<Duplicate />}
      disabled={!copier.copyAvailability.canCopy}
      title={!copier.copyAvailability.canCopy ? copyDisabledTooltip : undefined}
      onClick={copier.openCopyModal}
    >
      {formatMessage({
        id: getTrad('panel.copyButton'),
        defaultMessage: enMessages['panel.copyButton'],
      })}
    </Button>
  );

  return (
    <Box
      as="section"
      aria-label={formatMessage({
        id: getTrad('panel.title'),
        defaultMessage: enMessages['panel.title'],
      })}
      padding={4}
      background="neutral0"
      borderColor="neutral150"
      hasRadius
      shadow="tableShadow"
      width="100%"
    >
      <Flex direction="column" alignItems="stretch" gap={3}>
        <Flex justifyContent="space-between" alignItems="center" gap={2}>
          <Typography variant="sigma" textColor="neutral600">
            {formatMessage({
              id: getTrad('panel.title'),
              defaultMessage: enMessages['panel.title'],
            })}
          </Typography>
          <Badge>
            {copier.state.history.length === 0
              ? formatMessage({
                  id: getTrad('panel.clipboardEmpty'),
                  defaultMessage: enMessages['panel.clipboardEmpty'],
                })
              : formatMessage(
                  {
                    id: getTrad('panel.clipboardCount'),
                    defaultMessage: enMessages['panel.clipboardCount'],
                  },
                  { count: copier.state.history.length },
                )}
          </Badge>
        </Flex>

        <Divider />

        {!copier.copyAvailability.canCopy ? (
          <Tooltip description={copyDisabledTooltip}>
            <span style={{ display: 'block', width: '100%' }}>{copyButton}</span>
          </Tooltip>
        ) : (
          copyButton
        )}

        {copier.copyAvailability.warnUnsavedChanges && (
          <Flex alignItems="flex-start" gap={2}>
            <Box paddingTop={1}>
              <ExclamationMarkCircle aria-hidden width={12} height={12} />
            </Box>
            <Typography variant="pi" textColor="warning600">
              {formatMessage({
                id: getTrad('panel.dirtyHint'),
                defaultMessage: enMessages['panel.dirtyHint'],
              })}
            </Typography>
          </Flex>
        )}

        {copier.latestClip && (
          <Button
            variant="default"
            fullWidth
            startIcon={<Download />}
            loading={copier.state.busy === 'resolving' || copier.state.busy === 'pasting'}
            disabled={copier.state.busy !== 'idle'}
            onClick={() => {
              const latestId = copier.latestClip?.clipId;
              void copier.pasteLatest().then((outcome) => {
                if (
                  !outcome.ok &&
                  latestId &&
                  (outcome.reason === 'OVERWRITE_CONFIRMATION_REQUIRED' ||
                    outcome.reason === 'TARGET_SLOT_REQUIRED')
                ) {
                  copier.openPasteModal(latestId);
                }
              });
            }}
          >
            {formatMessage({
              id: getTrad('panel.pasteLatestButton'),
              defaultMessage: enMessages['panel.pasteLatestButton'],
            })}
          </Button>
        )}

        <Button
          variant="tertiary"
          fullWidth
          startIcon={<Download />}
          onClick={() => copier.openPasteModal()}
        >
          {formatMessage({
            id: getTrad('panel.pasteButton'),
            defaultMessage: enMessages['panel.pasteButton'],
          })}
        </Button>

        {copier.activeWarnings.length > 0 && (
          <Alert
            variant="default"
            title={formatMessage(
              {
                id: getTrad('panel.warningsTitle'),
                defaultMessage: enMessages['panel.warningsTitle'],
              },
              { count: copier.activeWarnings.length },
            )}
            closeLabel={formatMessage({
              id: getTrad('panel.dismissWarnings'),
              defaultMessage: enMessages['panel.dismissWarnings'],
            })}
            onClose={copier.dismissWarnings}
          >
            {copier.activeWarnings.map((warning, idx) => (
              <span
                key={`${warning.code}-${warning.path ?? idx}`}
                style={{ display: 'block' }}
              >
                {warning.path ? `${warning.path}: ${warning.message}` : warning.message}
              </span>
            ))}
          </Alert>
        )}
      </Flex>

      {copier.state.modal === 'copy' && (
        <CopyComponentModal
          isDirty={copier.isDirty}
          isCopying={copier.state.busy === 'copying'}
          searchQuery={copier.state.searchQuery}
          blocks={copier.filteredCopyableBlocks}
          totalBlockCount={copier.copyableBlocks.length}
          lastError={copier.state.lastError}
          onSearchChange={copier.setSearchQuery}
          onCopyBlock={(slotName, slotKind, index) => {
            void copier.copyBlock(slotName, index, slotKind);
          }}
          onClose={copier.closeModal}
        />
      )}

      {copier.state.modal === 'paste' && (
        <PasteComponentModal
          history={copier.state.history}
          maxHistoryItems={copier.maxHistoryItems}
          historyCompatibility={copier.historyCompatibility}
          selectedClip={copier.selectedClip}
          driftPreview={copier.selectedClipDrift}
          compatibleSlots={copier.compatibleSlots}
          selectedTargetSlot={copier.state.selectedTargetSlot}
          targetSlotItems={copier.targetSlotItems}
          placement={copier.state.placement}
          confirmOverwrite={copier.state.confirmOverwrite}
          isBusy={copier.state.busy === 'resolving' || copier.state.busy === 'pasting'}
          lastError={copier.state.lastError}
          onSelectClip={copier.selectClip}
          onDeleteClip={copier.deleteClip}
          onClearHistory={copier.clearHistory}
          onExportJson={copier.exportClipJson}
          onImportJson={copier.importClipJson}
          onSelectTargetSlot={copier.selectTargetSlot}
          onPlacementChange={copier.setPlacement}
          onConfirmOverwriteChange={copier.setConfirmOverwrite}
          onPaste={() => {
            void copier.pasteSelected();
          }}
          onClose={copier.closeModal}
        />
      )}
    </Box>
  );
};
