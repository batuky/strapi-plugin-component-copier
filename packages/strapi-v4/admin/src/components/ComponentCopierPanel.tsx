import React from 'react';
import { useIntl } from 'react-intl';
import {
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
import { PasteWarningsSummary } from './ExternalRefWarnings';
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

        {copier.state.lastPasteSummary && copier.state.lastPasteSummary.warnings.length > 0 && (
          <PasteWarningsSummary warnings={copier.state.lastPasteSummary.warnings} />
        )}
      </Flex>

      {copier.state.modal === 'copy' && (
        <CopyComponentModal
          isDirty={copier.isDirty}
          isCopying={copier.state.busy === 'copying'}
          searchQuery={copier.state.searchQuery}
          blocks={copier.filteredDynamicZoneBlocks}
          totalBlockCount={copier.dynamicZoneBlocks.length}
          lastError={copier.state.lastError}
          onSearchChange={copier.setSearchQuery}
          onCopyBlock={(slotName, index) => {
            void copier.copyBlock(slotName, index, 'dynamiczone');
          }}
          onClose={copier.closeModal}
        />
      )}

      {copier.state.modal === 'paste' && (
        <PasteComponentModal
          selectedClip={copier.selectedClip}
          crossOriginPreview={copier.crossOriginPreview}
          compatibleSlots={copier.compatibleSlots}
          selectedTargetSlot={copier.state.selectedTargetSlot}
          targetSlotItems={copier.targetSlotItems}
          placement={copier.state.placement}
          isBusy={copier.state.busy === 'resolving' || copier.state.busy === 'pasting'}
          lastError={copier.state.lastError}
          onSelectTargetSlot={copier.selectTargetSlot}
          onPlacementChange={copier.setPlacement}
          onPaste={() => {
            void copier.pasteSelected();
          }}
          onClose={copier.closeModal}
        />
      )}
    </Box>
  );
};
