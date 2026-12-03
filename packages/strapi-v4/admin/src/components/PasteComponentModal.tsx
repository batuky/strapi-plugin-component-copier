import React, { useState } from 'react';
import { useIntl } from 'react-intl';
import styled from 'styled-components';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Flex,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalLayout,
  Radio,
  RadioGroup,
  Tab,
  TabGroup,
  TabPanel,
  TabPanels,
  Tabs,
  Typography,
} from '@strapi/design-system';
import { Download, Trash } from '@strapi/icons';
import type {
  ClipboardItemV1,
  ImportClipboardJsonResult,
  PastePlacement,
  SchemaDriftResult,
  SlotCompatibilityResult,
} from '@strapi-plugin-component-copier/core';
import type {
  ClipCompatibilitySummary,
  CopyableSlotBlock,
} from '../hooks/useComponentCopier';
import enMessages from '../translations/en.json';
import type { CrossOriginPreviewInfo } from '../utils/external-refs';
import { getTrad } from '../utils/trad';
import { ClipboardJsonTab } from './ClipboardJsonTab';
import { CrossOriginWarningBanner } from './ExternalRefWarnings';

const StyledSelect = styled.select`
  width: 100%;
  padding: 8px 12px;
  border-radius: 4px;
  border: 1px solid ${({ theme }) => theme.colors.neutral200};
  background: ${({ theme }) => theme.colors.neutral0};
  color: ${({ theme }) => theme.colors.neutral800};
  font-size: 0.875rem;
`;

export interface PasteComponentModalProps {
  history: ClipboardItemV1[];
  maxHistoryItems: number;
  historyCompatibility: Record<string, ClipCompatibilitySummary>;
  selectedClip: ClipboardItemV1 | null;
  driftPreview?: SchemaDriftResult | null;
  crossOriginPreview?: CrossOriginPreviewInfo | null;
  compatibleSlots: SlotCompatibilityResult[];
  selectedTargetSlot: string | null;
  targetSlotItems: CopyableSlotBlock[];
  placement: PastePlacement;
  confirmOverwrite: boolean;
  isBusy: boolean;
  lastError: string | null;
  onSelectClip: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onClearHistory: () => void;
  onExportJson: (clipId: string) => string | null;
  onImportJson: (json: string) => ImportClipboardJsonResult;
  onSelectTargetSlot: (slotName: string) => void;
  onPlacementChange: (placement: PastePlacement) => void;
  onConfirmOverwriteChange: (confirmed: boolean) => void;
  onPaste: () => void;
  onClose: () => void;
}

export const PasteComponentModal: React.FC<PasteComponentModalProps> = ({
  history,
  maxHistoryItems,
  historyCompatibility,
  selectedClip,
  driftPreview = null,
  crossOriginPreview = null,
  compatibleSlots,
  selectedTargetSlot,
  targetSlotItems,
  placement,
  confirmOverwrite,
  isBusy,
  lastError,
  onSelectClip,
  onDeleteClip,
  onClearHistory,
  onExportJson,
  onImportJson,
  onSelectTargetSlot,
  onPlacementChange,
  onConfirmOverwriteChange,
  onPaste,
  onClose,
}) => {
  const { formatMessage } = useIntl();
  const [selectedTabIndex, setSelectedTabIndex] = useState(0);

  const validSlots = compatibleSlots.filter((s) => s.compatible);
  const blockedSlot = compatibleSlots.find((s) => !s.compatible);
  const activeSlot =
    validSlots.find((s) => s.slotName === selectedTargetSlot) ??
    (validSlots.length === 1 ? validSlots[0] : undefined);

  const needsOverwriteConfirm = Boolean(activeSlot?.requiresOverwriteConfirmation);
  const canPaste = Boolean(
    selectedClip && activeSlot && !isBusy && (!needsOverwriteConfirm || confirmOverwrite),
  );
  const placementMode = placement.mode;
  const afterIndex = placement.mode === 'after' ? placement.index : 0;

  return (
    <ModalLayout onClose={onClose} labelledBy="component-copier-paste-title">
      <ModalHeader>
        <Typography
          fontWeight="bold"
          textColor="neutral800"
          as="h2"
          id="component-copier-paste-title"
        >
          {formatMessage({
            id: getTrad('pasteModal.title'),
            defaultMessage: enMessages['pasteModal.title'],
          })}
        </Typography>
      </ModalHeader>

      <ModalBody>
        <TabGroup
          id="component-copier-paste-tabs"
          label={formatMessage({
            id: getTrad('pasteModal.tabsLabel'),
            defaultMessage: enMessages['pasteModal.tabsLabel'],
          })}
          selectedTabIndex={selectedTabIndex}
          onTabChange={setSelectedTabIndex}
          variant="simple"
        >
          <Tabs>
            <Tab>
              {formatMessage({
                id: getTrad('pasteModal.tabHistory'),
                defaultMessage: enMessages['pasteModal.tabHistory'],
              })}
            </Tab>
            <Tab>
              {formatMessage({
                id: getTrad('pasteModal.tabJson'),
                defaultMessage: enMessages['pasteModal.tabJson'],
              })}
            </Tab>
          </Tabs>

          <TabPanels>
            <TabPanel>
              <Box paddingTop={4}>
                <Flex direction="column" alignItems="stretch" gap={4}>
                  {lastError && (
                    <Alert variant="danger" title="Error">
                      {lastError}
                    </Alert>
                  )}

                  {history.length === 0 || !selectedClip ? (
            <Box padding={4} background="neutral100" hasRadius>
              <Typography textColor="neutral600">
                {formatMessage({
                  id: getTrad('pasteModal.emptyClipboard'),
                  defaultMessage: enMessages['pasteModal.emptyClipboard'],
                })}
              </Typography>
            </Box>
          ) : (
            <>
              <Flex direction="column" alignItems="stretch" gap={2}>
                <Flex justifyContent="space-between" alignItems="center" gap={2}>
                  <Typography variant="sigma" textColor="neutral600">
                    {formatMessage(
                      {
                        id: getTrad('pasteModal.historyHeader'),
                        defaultMessage: enMessages['pasteModal.historyHeader'],
                      },
                      { count: history.length, max: maxHistoryItems },
                    )}
                  </Typography>
                  <Button
                    variant="danger-light"
                    size="S"
                    startIcon={<Trash />}
                    onClick={onClearHistory}
                  >
                    {formatMessage({
                      id: getTrad('pasteModal.clearHistory'),
                      defaultMessage: enMessages['pasteModal.clearHistory'],
                    })}
                  </Button>
                </Flex>

                <Flex direction="column" alignItems="stretch" gap={2}>
                  {history.map((clip) => {
                    const isSelected = clip.clipId === selectedClip.clipId;
                    const compatStatus =
                      historyCompatibility[clip.clipId]?.status ?? 'incompatible';
                    const compatKey =
                      compatStatus === 'compatible'
                        ? 'pasteModal.badgeCompatible'
                        : compatStatus === 'max_limit'
                          ? 'pasteModal.badgeMaxLimit'
                          : 'pasteModal.badgeIncompatible';
                    const removeLabel = formatMessage(
                      {
                        id: getTrad('pasteModal.removeClipLabel'),
                        defaultMessage: enMessages['pasteModal.removeClipLabel'],
                      },
                      { label: clip.previewLabel },
                    );

                    return (
                      <Box
                        key={clip.clipId}
                        padding={3}
                        background={isSelected ? 'primary100' : 'neutral100'}
                        borderColor={isSelected ? 'primary600' : 'neutral200'}
                        hasRadius
                      >
                        <Flex justifyContent="space-between" alignItems="center" gap={2}>
                          <Box
                            as="button"
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => onSelectClip(clip.clipId)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              textAlign: 'left',
                              cursor: 'pointer',
                              flex: 1,
                            }}
                          >
                            <Flex direction="column" alignItems="flex-start" gap={1}>
                              <Flex alignItems="center" gap={2} wrap="wrap">
                                <Typography fontWeight="bold" textColor="neutral800">
                                  {clip.previewLabel}
                                </Typography>
                                <Badge>{clip.componentUid}</Badge>
                                <Badge active={compatStatus === 'compatible'}>
                                  {formatMessage({
                                    id: getTrad(compatKey),
                                    defaultMessage: enMessages[compatKey],
                                  })}
                                </Badge>
                              </Flex>
                              <Typography variant="pi" textColor="neutral600">
                                {formatMessage(
                                  {
                                    id: getTrad('copyModal.counts'),
                                    defaultMessage: enMessages['copyModal.counts'],
                                  },
                                  clip.counts,
                                )}
                              </Typography>
                            </Flex>
                          </Box>

                          <IconButton
                            label={removeLabel}
                            icon={<Trash />}
                            noBorder
                            onClick={() => onDeleteClip(clip.clipId)}
                          />
                        </Flex>
                      </Box>
                    );
                  })}
                </Flex>
              </Flex>

              <CrossOriginWarningBanner preview={crossOriginPreview} />

              {validSlots.length === 0 ? (
                <Alert variant="danger" title={selectedClip.componentUid}>
                  {blockedSlot?.message ??
                    formatMessage(
                      {
                        id: getTrad('pasteModal.noCompatibleSlot'),
                        defaultMessage: enMessages['pasteModal.noCompatibleSlot'],
                      },
                      { componentUid: selectedClip.componentUid },
                    )}
                </Alert>
              ) : (
                <>
                  {validSlots.length > 1 ? (
                    <Flex direction="column" alignItems="stretch" gap={1}>
                      <Typography
                        as="label"
                        htmlFor="component-copier-target-slot"
                        variant="pi"
                        fontWeight="bold"
                        textColor="neutral800"
                      >
                        {formatMessage({
                          id: getTrad('pasteModal.targetSlotLabel'),
                          defaultMessage: enMessages['pasteModal.targetSlotLabel'],
                        })}
                      </Typography>
                      <StyledSelect
                        id="component-copier-target-slot"
                        aria-label={formatMessage({
                          id: getTrad('pasteModal.targetSlotLabel'),
                          defaultMessage: enMessages['pasteModal.targetSlotLabel'],
                        })}
                        value={activeSlot?.slotName ?? ''}
                        onChange={(event) => onSelectTargetSlot(event.target.value)}
                      >
                        <option value="" disabled>
                          --
                        </option>
                        {validSlots.map((slot) => (
                          <option key={slot.slotName} value={slot.slotName}>
                            {slot.slotName}
                          </option>
                        ))}
                      </StyledSelect>
                    </Flex>
                  ) : (
                    <Flex alignItems="center" gap={2}>
                      <Typography variant="pi" fontWeight="bold" textColor="neutral800">
                        {formatMessage({
                          id: getTrad('pasteModal.targetSlotLabel'),
                          defaultMessage: enMessages['pasteModal.targetSlotLabel'],
                        })}
                        :
                      </Typography>
                      <Badge active>{activeSlot?.slotName}</Badge>
                    </Flex>
                  )}

                  {activeSlot && driftPreview && driftPreview.skippedFields.length > 0 && (
                    <Alert
                      variant="default"
                      title={formatMessage({
                        id: getTrad('pasteModal.schemaDriftTitle'),
                        defaultMessage: enMessages['pasteModal.schemaDriftTitle'],
                      })}
                    >
                      {formatMessage(
                        {
                          id: getTrad('pasteModal.schemaDriftBody'),
                          defaultMessage: enMessages['pasteModal.schemaDriftBody'],
                        },
                        {
                          count: driftPreview.skippedFields.length,
                          fields: driftPreview.skippedFields.join(', '),
                        },
                      )}
                    </Alert>
                  )}

                  {activeSlot && activeSlot.requiresOverwriteConfirmation && (
                    <Flex direction="column" alignItems="stretch" gap={2}>
                      <Alert
                        variant="default"
                        title={formatMessage({
                          id: getTrad('pasteModal.overwriteTitle'),
                          defaultMessage: enMessages['pasteModal.overwriteTitle'],
                        })}
                      >
                        {formatMessage(
                          {
                            id: getTrad('pasteModal.overwriteBody'),
                            defaultMessage: enMessages['pasteModal.overwriteBody'],
                          },
                          { slotName: activeSlot.slotName },
                        )}
                      </Alert>
                      <Checkbox
                        name="component-copier-confirm-overwrite"
                        value={confirmOverwrite}
                        onValueChange={onConfirmOverwriteChange}
                      >
                        {formatMessage(
                          {
                            id: getTrad('pasteModal.overwriteConfirmLabel'),
                            defaultMessage: enMessages['pasteModal.overwriteConfirmLabel'],
                          },
                          { slotName: activeSlot.slotName },
                        )}
                      </Checkbox>
                    </Flex>
                  )}

                  {activeSlot && activeSlot.slotKind !== 'single' && (
                    <Flex direction="column" alignItems="stretch" gap={2}>
                      <Typography
                        id="component-copier-placement-label"
                        variant="pi"
                        fontWeight="bold"
                        textColor="neutral800"
                      >
                        {formatMessage({
                          id: getTrad('pasteModal.placementLegend'),
                          defaultMessage: enMessages['pasteModal.placementLegend'],
                        })}
                      </Typography>

                      <RadioGroup
                        labelledBy="component-copier-placement-label"
                        name="component-copier-placement"
                        value={placementMode}
                        onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                          const mode = event.target.value;
                          if (mode === 'top') {
                            onPlacementChange({ mode: 'top' });
                          } else if (mode === 'after') {
                            onPlacementChange({ mode: 'after', index: 0 });
                          } else {
                            onPlacementChange({ mode: 'bottom' });
                          }
                        }}
                      >
                        <Flex direction="column" alignItems="flex-start" gap={2}>
                          <Radio value="bottom">
                            {formatMessage({
                              id: getTrad('pasteModal.placementBottom'),
                              defaultMessage: enMessages['pasteModal.placementBottom'],
                            })}
                          </Radio>
                          <Radio value="top">
                            {formatMessage({
                              id: getTrad('pasteModal.placementTop'),
                              defaultMessage: enMessages['pasteModal.placementTop'],
                            })}
                          </Radio>
                          <Radio value="after" disabled={targetSlotItems.length === 0}>
                            {formatMessage({
                              id: getTrad('pasteModal.placementAfter'),
                              defaultMessage: enMessages['pasteModal.placementAfter'],
                            })}
                          </Radio>
                        </Flex>
                      </RadioGroup>

                      {placementMode === 'after' && targetSlotItems.length > 0 && (
                        <Flex direction="column" alignItems="stretch" gap={1}>
                          <Typography
                            as="label"
                            htmlFor="component-copier-after-index"
                            variant="pi"
                            fontWeight="bold"
                            textColor="neutral800"
                          >
                            {formatMessage({
                              id: getTrad('pasteModal.afterIndexLabel'),
                              defaultMessage: enMessages['pasteModal.afterIndexLabel'],
                            })}
                          </Typography>
                          <StyledSelect
                            id="component-copier-after-index"
                            aria-label={formatMessage({
                              id: getTrad('pasteModal.afterIndexLabel'),
                              defaultMessage: enMessages['pasteModal.afterIndexLabel'],
                            })}
                            value={String(afterIndex)}
                            onChange={(event) =>
                              onPlacementChange({
                                mode: 'after',
                                index: Number(event.target.value),
                              })
                            }
                          >
                            {targetSlotItems.map((item) => {
                              const idx = item.index ?? 0;
                              return (
                                <option key={idx} value={String(idx)}>
                                  {formatMessage(
                                    {
                                      id: getTrad('pasteModal.afterOption'),
                                      defaultMessage: enMessages['pasteModal.afterOption'],
                                    },
                                    {
                                      index: idx + 1,
                                      label: item.previewLabel,
                                      uid: item.componentUid,
                                    },
                                  )}
                                </option>
                              );
                            })}
                          </StyledSelect>
                        </Flex>
                      )}
                    </Flex>
                  )}
                </>
              )}
            </>
                  )}
                </Flex>
              </Box>
            </TabPanel>

            <TabPanel>
              <ClipboardJsonTab
                history={history}
                selectedClipId={selectedClip?.clipId ?? null}
                onExportJson={onExportJson}
                onImportJson={onImportJson}
                onImported={() => setSelectedTabIndex(0)}
              />
            </TabPanel>
          </TabPanels>
        </TabGroup>
      </ModalBody>

      <ModalFooter
        startActions={
          <Button variant="tertiary" onClick={onClose}>
            {formatMessage({
              id: getTrad('pasteModal.close'),
              defaultMessage: enMessages['pasteModal.close'],
            })}
          </Button>
        }
        endActions={
          <Button
            variant="default"
            startIcon={<Download />}
            disabled={!canPaste}
            loading={isBusy}
            onClick={onPaste}
          >
            {formatMessage({
              id: getTrad(isBusy ? 'pasteModal.pasting' : 'pasteModal.pasteAction'),
              defaultMessage: enMessages[isBusy ? 'pasteModal.pasting' : 'pasteModal.pasteAction'],
            })}
          </Button>
        }
      />
    </ModalLayout>
  );
};
