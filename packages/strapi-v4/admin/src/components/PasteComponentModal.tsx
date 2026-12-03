import React from 'react';
import { useIntl } from 'react-intl';
import styled from 'styled-components';
import {
  Alert,
  Badge,
  Box,
  Button,
  Flex,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalLayout,
  Radio,
  RadioGroup,
  Typography,
} from '@strapi/design-system';
import { Download } from '@strapi/icons';
import type {
  ClipboardItemV1,
  PastePlacement,
  SlotCompatibilityResult,
} from '@strapi-plugin-component-copier/core';
import type { CopyableSlotBlock } from '../hooks/useComponentCopier';
import enMessages from '../translations/en.json';
import type { CrossOriginPreviewInfo } from '../utils/external-refs';
import { getTrad } from '../utils/trad';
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
  selectedClip: ClipboardItemV1 | null;
  crossOriginPreview?: CrossOriginPreviewInfo | null;
  compatibleSlots: SlotCompatibilityResult[];
  selectedTargetSlot: string | null;
  targetSlotItems: CopyableSlotBlock[];
  placement: PastePlacement;
  isBusy: boolean;
  lastError: string | null;
  onSelectTargetSlot: (slotName: string) => void;
  onPlacementChange: (placement: PastePlacement) => void;
  onPaste: () => void;
  onClose: () => void;
}

export const PasteComponentModal: React.FC<PasteComponentModalProps> = ({
  selectedClip,
  crossOriginPreview = null,
  compatibleSlots,
  selectedTargetSlot,
  targetSlotItems,
  placement,
  isBusy,
  lastError,
  onSelectTargetSlot,
  onPlacementChange,
  onPaste,
  onClose,
}) => {
  const { formatMessage } = useIntl();

  const validSlots = compatibleSlots.filter((s) => s.compatible);
  const blockedSlot = compatibleSlots.find((s) => !s.compatible);
  const activeSlot =
    validSlots.find((s) => s.slotName === selectedTargetSlot) ??
    (validSlots.length === 1 ? validSlots[0] : undefined);

  const canPaste = Boolean(selectedClip && activeSlot && !isBusy);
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
        <Flex direction="column" alignItems="stretch" gap={4}>
          {lastError && (
            <Alert variant="danger" title="Error">
              {lastError}
            </Alert>
          )}

          {!selectedClip ? (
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
              <Box padding={3} background="neutral100" borderColor="neutral200" hasRadius>
                <Flex direction="column" alignItems="flex-start" gap={1}>
                  <Typography variant="sigma" textColor="neutral600">
                    {formatMessage({
                      id: getTrad('pasteModal.selectedClip'),
                      defaultMessage: enMessages['pasteModal.selectedClip'],
                    })}
                  </Typography>
                  <Flex alignItems="center" gap={2}>
                    <Typography fontWeight="bold" textColor="neutral800">
                      {selectedClip.previewLabel}
                    </Typography>
                    <Badge>{selectedClip.componentUid}</Badge>
                  </Flex>
                  <Typography variant="pi" textColor="neutral600">
                    {formatMessage(
                      {
                        id: getTrad('copyModal.counts'),
                        defaultMessage: enMessages['copyModal.counts'],
                      },
                      selectedClip.counts,
                    )}
                  </Typography>
                </Flex>
              </Box>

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
                            {targetSlotItems.map((item) => (
                              <option key={item.index} value={String(item.index)}>
                                {formatMessage(
                                  {
                                    id: getTrad('pasteModal.afterOption'),
                                    defaultMessage: enMessages['pasteModal.afterOption'],
                                  },
                                  {
                                    index: item.index + 1,
                                    label: item.previewLabel,
                                    uid: item.componentUid,
                                  },
                                )}
                              </option>
                            ))}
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
