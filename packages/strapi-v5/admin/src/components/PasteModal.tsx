import * as React from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  EmptyStateLayout,
  Field,
  Flex,
  IconButton,
  Modal,
  SingleSelect,
  SingleSelectOption,
  Tabs,
  Textarea,
  Typography,
} from '@strapi/design-system';
import { Download, Duplicate, Trash, Upload } from '@strapi/icons';
import { useIntl } from 'react-intl';
import type { UseComponentCopierReturn } from '../hooks/useComponentCopier';
import { getTranslation } from '../utils/getTranslation';

export interface PasteModalProps {
  copier: UseComponentCopierReturn;
}

export function PasteModal({ copier }: PasteModalProps) {
  const { formatMessage } = useIntl();
  const {
    state,
    pasteAvailability,
    selectedClip,
    selectedClipDrift,
    historyCompatibility,
    compatibleSlots,
    selectedSlotCompatibility,
    targetSlotItems,
    isSelectedClipCrossOrigin,
    isSelectedClipCrossLocale,
    currentLocale,
    closeModal,
    selectClip,
    selectTargetSlot,
    setPlacement,
    setConfirmOverwrite,
    paste,
    importClipJson,
    exportClipJson,
    deleteClip,
    clearHistory,
  } = copier;

  const isOpen = state.modal === 'paste';
  const [activeTab, setActiveTab] = React.useState<'clipboard' | 'json'>('clipboard');
  const [importText, setImportText] = React.useState('');
  const [exportedJson, setExportedJson] = React.useState('');

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab('clipboard');
      setExportedJson('');
    }
  }, [isOpen]);

  const handleExport = (clipId: string) => {
    const json = exportClipJson(clipId);
    if (json) {
      setExportedJson(json);
      setActiveTab('json');
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(json).catch(() => {});
      }
    }
  };

  const handleImport = () => {
    const result = importClipJson(importText);
    if (result.ok) {
      setImportText('');
      setActiveTab('clipboard');
    }
  };

  const usableSlots = compatibleSlots.filter((s) => s.compatible);
  const firstBlockedSlot = compatibleSlots.find((s) => !s.compatible);
  const canPasteSelected =
    pasteAvailability.canPaste &&
    Boolean(selectedClip) &&
    Boolean(selectedSlotCompatibility?.compatible) &&
    (!selectedSlotCompatibility?.requiresOverwriteConfirmation || state.confirmOverwrite) &&
    state.busy === 'idle';

  const placementMode = state.placement.mode;

  return (
    <Modal.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          closeModal();
        }
      }}
    >
      <Modal.Content aria-describedby={undefined}>
        <Modal.Header>
          <Modal.Title>
            {formatMessage({
              id: getTranslation('pasteModal.title'),
              defaultMessage: 'Paste / Clipboard History',
            })}
          </Modal.Title>
        </Modal.Header>

        <Modal.Body>
          <Tabs.Root
            value={activeTab}
            onValueChange={(val) => setActiveTab(val === 'json' ? 'json' : 'clipboard')}
          >
            <Tabs.List>
              <Tabs.Trigger value="clipboard">
                {formatMessage({
                  id: getTranslation('pasteModal.tab.clipboard'),
                  defaultMessage: 'Clipboard History',
                })}
              </Tabs.Trigger>
              <Tabs.Trigger value="json">
                {formatMessage({
                  id: getTranslation('pasteModal.tab.json'),
                  defaultMessage: 'Import / Export JSON',
                })}
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="clipboard">
              <Box paddingTop={4}>
                <Flex direction="column" alignItems="stretch" gap={4}>
                  {state.lastError && <Alert variant="danger">{state.lastError}</Alert>}

                  {state.history.length === 0 ? (
                    <EmptyStateLayout
                      content={formatMessage({
                        id: getTranslation('pasteModal.emptyHistory'),
                        defaultMessage:
                          'Clipboard History is empty. Copy a component or import JSON to begin.',
                      })}
                    />
                  ) : (
                    <>
                      <Flex justifyContent="space-between" alignItems="center">
                        <Typography variant="sigma" textColor="neutral600">
                          {formatMessage(
                            {
                              id: getTranslation('panel.historyCount'),
                              defaultMessage:
                                '{count, plural, =0 {Empty clipboard} one {1 item in clipboard} other {# items in clipboard}}',
                            },
                            { count: state.history.length },
                          )}
                        </Typography>
                        <Button
                          size="S"
                          variant="danger-light"
                          startIcon={<Trash />}
                          onClick={clearHistory}
                        >
                          {formatMessage({
                            id: getTranslation('pasteModal.clearHistory'),
                            defaultMessage: 'Clear History',
                          })}
                        </Button>
                      </Flex>

                      <Flex direction="column" alignItems="stretch" gap={2}>
                        {state.history.map((clip) => {
                          const isSelected = clip.clipId === selectedClip?.clipId;
                          const compatStatus =
                            historyCompatibility[clip.clipId]?.status ?? 'incompatible';
                          const compatBadge =
                            compatStatus === 'compatible'
                              ? {
                                  id: getTranslation('pasteModal.badgeCompatible'),
                                  defaultMessage: 'Compatible',
                                }
                              : compatStatus === 'max_limit'
                                ? {
                                    id: getTranslation('pasteModal.badgeMaxLimit'),
                                    defaultMessage: 'Max limit reached',
                                  }
                                : {
                                    id: getTranslation('pasteModal.badgeIncompatible'),
                                    defaultMessage: 'Incompatible',
                                  };
                          return (
                            <Box
                              key={clip.clipId}
                              padding={3}
                              hasRadius
                              borderColor={isSelected ? 'primary600' : 'neutral200'}
                              background={isSelected ? 'primary100' : 'neutral0'}
                            >
                              <Flex justifyContent="space-between" alignItems="center" gap={2}>
                                <Button
                                  variant="ghost"
                                  onClick={() => selectClip(clip.clipId)}
                                  aria-pressed={isSelected}
                                >
                                  <Flex direction="column" alignItems="flex-start" gap={1}>
                                    <Flex gap={2} alignItems="center" wrap="wrap">
                                      <Typography variant="omega" fontWeight="bold">
                                        {clip.previewLabel}
                                      </Typography>
                                      <Badge>{clip.componentUid}</Badge>
                                      <Badge active={compatStatus === 'compatible'}>
                                        {formatMessage(compatBadge)}
                                      </Badge>
                                    </Flex>
                                    <Typography variant="pi" textColor="neutral600">
                                      {clip.sourceModelUid} · {clip.sourceSlot}
                                      {clip.sourceStatus ? ` · ${clip.sourceStatus}` : ''}
                                      {clip.sourceLocale ? ` · ${clip.sourceLocale}` : ''}
                                    </Typography>
                                  </Flex>
                                </Button>

                                <Flex gap={1}>
                                  <IconButton
                                    label={formatMessage({
                                      id: getTranslation('pasteModal.exportClip'),
                                      defaultMessage: 'Export JSON',
                                    })}
                                    onClick={() => handleExport(clip.clipId)}
                                  >
                                    <Download />
                                  </IconButton>
                                  <IconButton
                                    label={formatMessage({
                                      id: getTranslation('pasteModal.deleteClip'),
                                      defaultMessage: 'Delete Clipboard Item',
                                    })}
                                    onClick={() => deleteClip(clip.clipId)}
                                  >
                                    <Trash />
                                  </IconButton>
                                </Flex>
                              </Flex>
                            </Box>
                          );
                        })}
                      </Flex>

                      {selectedClip && (
                        <>
                          <Divider />

                          {isSelectedClipCrossOrigin && (
                            <Alert variant="default">
                              {formatMessage(
                                {
                                  id: getTranslation('pasteModal.crossOriginNotice'),
                                  defaultMessage:
                                    'Cross-origin Clipboard Item ({sourceOrigin}). External References (Media Assets and Relation Targets) will be stripped on paste.',
                                },
                                { sourceOrigin: selectedClip.sourceOrigin },
                              )}
                            </Alert>
                          )}

                          {isSelectedClipCrossLocale && selectedClip.sourceLocale && currentLocale && (
                            <Alert variant="default">
                              {formatMessage(
                                {
                                  id: getTranslation('pasteModal.crossLocaleNotice'),
                                  defaultMessage:
                                    'Cross-locale paste ({sourceLocale} → {targetLocale}). Localized Relation Targets will be resolved to "{targetLocale}" automatically.',
                                },
                                {
                                  sourceLocale: selectedClip.sourceLocale,
                                  targetLocale: currentLocale,
                                },
                              )}
                            </Alert>
                          )}

                          {compatibleSlots.length === 0 ? (
                            <Alert variant="danger">
                              {formatMessage(
                                {
                                  id: getTranslation('pasteModal.noCompatibleSlot'),
                                  defaultMessage:
                                    'This Target Entry has no Component Slot compatible with {componentUid}.',
                                },
                                { componentUid: selectedClip.componentUid },
                              )}
                            </Alert>
                          ) : usableSlots.length === 0 && firstBlockedSlot ? (
                            <Alert variant="danger">
                              {firstBlockedSlot.blockedReason === 'MAX_LIMIT_REACHED' &&
                              firstBlockedSlot.max !== undefined
                                ? formatMessage(
                                    {
                                      id: getTranslation('pasteModal.maxLimitReached'),
                                      defaultMessage:
                                        'Component Slot "{slotName}" has reached its maximum limit of {max} item(s).',
                                    },
                                    {
                                      slotName: firstBlockedSlot.slotName,
                                      max: firstBlockedSlot.max,
                                    },
                                  )
                                : (firstBlockedSlot.message ?? '')}
                            </Alert>
                          ) : (
                            <Flex direction="column" alignItems="stretch" gap={3}>
                              <Field.Root name="targetSlot">
                                <Field.Label>
                                  {formatMessage({
                                    id: getTranslation('pasteModal.targetSlotLabel'),
                                    defaultMessage: 'Target Component Slot',
                                  })}
                                </Field.Label>
                                <SingleSelect
                                  aria-label={formatMessage({
                                    id: getTranslation('pasteModal.targetSlotLabel'),
                                    defaultMessage: 'Target Component Slot',
                                  })}
                                  placeholder={formatMessage({
                                    id: getTranslation('pasteModal.targetSlotPlaceholder'),
                                    defaultMessage: 'Select a compatible Component Slot',
                                  })}
                                  value={state.selectedTargetSlot ?? undefined}
                                  onChange={(value) => selectTargetSlot(String(value))}
                                >
                                  {compatibleSlots.map((slot) => (
                                    <SingleSelectOption
                                      key={slot.slotName}
                                      value={slot.slotName}
                                      disabled={!slot.compatible}
                                    >
                                      {slot.slotName} ({slot.slotKind}
                                      {slot.max !== undefined
                                        ? ` · ${slot.currentCount}/${slot.max}`
                                        : ''}
                                      )
                                    </SingleSelectOption>
                                  ))}
                                </SingleSelect>
                              </Field.Root>

                              {selectedSlotCompatibility &&
                                !selectedSlotCompatibility.compatible &&
                                selectedSlotCompatibility.message && (
                                  <Alert variant="danger">{selectedSlotCompatibility.message}</Alert>
                                )}

                              {selectedClipDrift && selectedClipDrift.skippedFields.length > 0 && (
                                <Alert
                                  variant="default"
                                  title={formatMessage({
                                    id: getTranslation('pasteModal.schemaDriftTitle'),
                                    defaultMessage: 'Schema Drift detected',
                                  })}
                                >
                                  {formatMessage(
                                    {
                                      id: getTranslation('pasteModal.schemaDriftBody'),
                                      defaultMessage:
                                        '{count, plural, one {# incompatible field will be skipped} other {# incompatible fields will be skipped}}: {fields}. Remaining valid fields will still be pasted.',
                                    },
                                    {
                                      count: selectedClipDrift.skippedFields.length,
                                      fields: selectedClipDrift.skippedFields.join(', '),
                                    },
                                  )}
                                </Alert>
                              )}

                              {selectedSlotCompatibility?.compatible &&
                                selectedSlotCompatibility.slotKind === 'single' &&
                                selectedSlotCompatibility.requiresOverwriteConfirmation && (
                                  <Flex direction="column" alignItems="stretch" gap={2}>
                                    <Alert variant="default">
                                      {formatMessage(
                                        {
                                          id: getTranslation('pasteModal.overwriteWarning'),
                                          defaultMessage:
                                            'Component Slot "{slotName}" already contains data. Confirm overwrite to replace it.',
                                        },
                                        { slotName: selectedSlotCompatibility.slotName },
                                      )}
                                    </Alert>
                                    <Checkbox
                                      checked={state.confirmOverwrite}
                                      onCheckedChange={(checked) =>
                                        setConfirmOverwrite(checked === true)
                                      }
                                    >
                                      {formatMessage(
                                        {
                                          id: getTranslation('pasteModal.overwriteLabel'),
                                          defaultMessage:
                                            'Confirm overwrite of existing Single Component data in "{slotName}"',
                                        },
                                        { slotName: selectedSlotCompatibility.slotName },
                                      )}
                                    </Checkbox>
                                  </Flex>
                                )}

                              {selectedSlotCompatibility?.compatible &&
                                selectedSlotCompatibility.slotKind !== 'single' && (
                                  <Flex direction="column" alignItems="stretch" gap={3}>
                                    <Field.Root name="placementMode">
                                      <Field.Label>
                                        {formatMessage({
                                          id: getTranslation('pasteModal.placementLabel'),
                                          defaultMessage: 'Paste Placement',
                                        })}
                                      </Field.Label>
                                      <SingleSelect
                                        aria-label={formatMessage({
                                          id: getTranslation('pasteModal.placementLabel'),
                                          defaultMessage: 'Paste Placement',
                                        })}
                                        value={placementMode}
                                        onChange={(value) => {
                                          const mode = String(value);
                                          if (mode === 'top') {
                                            setPlacement({ mode: 'top' });
                                          } else if (mode === 'after') {
                                            setPlacement({ mode: 'after', index: 0 });
                                          } else {
                                            setPlacement({ mode: 'bottom' });
                                          }
                                        }}
                                      >
                                        <SingleSelectOption value="bottom">
                                          {formatMessage({
                                            id: getTranslation('pasteModal.placement.bottom'),
                                            defaultMessage: 'At the bottom (default)',
                                          })}
                                        </SingleSelectOption>
                                        <SingleSelectOption value="top">
                                          {formatMessage({
                                            id: getTranslation('pasteModal.placement.top'),
                                            defaultMessage: 'At the top',
                                          })}
                                        </SingleSelectOption>
                                        {targetSlotItems.length > 0 && (
                                          <SingleSelectOption value="after">
                                            {formatMessage({
                                              id: getTranslation('pasteModal.placement.after'),
                                              defaultMessage: 'After an existing item',
                                            })}
                                          </SingleSelectOption>
                                        )}
                                      </SingleSelect>
                                    </Field.Root>

                                    {state.placement.mode === 'after' && targetSlotItems.length > 0 && (
                                      <Field.Root name="afterIndex">
                                        <Field.Label>
                                          {formatMessage({
                                            id: getTranslation('pasteModal.placement.afterIndexLabel'),
                                            defaultMessage: 'Insert after item',
                                          })}
                                        </Field.Label>
                                        <SingleSelect
                                          aria-label={formatMessage({
                                            id: getTranslation(
                                              'pasteModal.placement.afterIndexLabel',
                                            ),
                                            defaultMessage: 'Insert after item',
                                          })}
                                          value={String(state.placement.index)}
                                          onChange={(value) =>
                                            setPlacement({ mode: 'after', index: Number(value) })
                                          }
                                        >
                                          {targetSlotItems.map((item) => (
                                            <SingleSelectOption
                                              key={item.index}
                                              value={String(item.index)}
                                            >
                                              {item.label}
                                            </SingleSelectOption>
                                          ))}
                                        </SingleSelect>
                                      </Field.Root>
                                    )}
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
            </Tabs.Content>

            <Tabs.Content value="json">
              <Box paddingTop={4}>
                <Flex direction="column" alignItems="stretch" gap={4}>
                  {state.lastError && <Alert variant="danger">{state.lastError}</Alert>}

                  <Field.Root name="importJson">
                    <Field.Label>
                      {formatMessage({
                        id: getTranslation('json.importLabel'),
                        defaultMessage: 'Import Clipboard Item JSON',
                      })}
                    </Field.Label>
                    <Textarea
                      aria-label={formatMessage({
                        id: getTranslation('json.importLabel'),
                        defaultMessage: 'Import Clipboard Item JSON',
                      })}
                      placeholder={formatMessage({
                        id: getTranslation('json.importPlaceholder'),
                        defaultMessage: 'Paste exported Clipboard Item JSON here…',
                      })}
                      value={importText}
                      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                        setImportText(e.target.value)
                      }
                    />
                  </Field.Root>

                  <Flex justifyContent="flex-end">
                    <Button
                      variant="secondary"
                      startIcon={<Upload />}
                      disabled={importText.trim().length === 0}
                      onClick={handleImport}
                    >
                      {formatMessage({
                        id: getTranslation('json.importAction'),
                        defaultMessage: 'Import JSON',
                      })}
                    </Button>
                  </Flex>

                  {exportedJson && (
                    <>
                      <Divider />
                      <Field.Root name="exportedJson">
                        <Field.Label>
                          {formatMessage({
                            id: getTranslation('json.exportLabel'),
                            defaultMessage: 'Exported Clipboard Item JSON',
                          })}
                        </Field.Label>
                        <Textarea
                          aria-label={formatMessage({
                            id: getTranslation('json.exportLabel'),
                            defaultMessage: 'Exported Clipboard Item JSON',
                          })}
                          value={exportedJson}
                          readOnly
                        />
                      </Field.Root>
                    </>
                  )}
                </Flex>
              </Box>
            </Tabs.Content>
          </Tabs.Root>
        </Modal.Body>

        <Modal.Footer>
          <Modal.Close>
            <Button variant="tertiary">
              {formatMessage({
                id: getTranslation('pasteModal.closeAction'),
                defaultMessage: 'Close',
              })}
            </Button>
          </Modal.Close>
          {activeTab === 'clipboard' && (
            <Button
              startIcon={<Duplicate />}
              loading={state.busy === 'resolving' || state.busy === 'pasting'}
              disabled={!canPasteSelected}
              onClick={() => void paste()}
            >
              {state.busy === 'resolving'
                ? formatMessage({
                    id: getTranslation('pasteModal.resolvingAction'),
                    defaultMessage: 'Resolving references…',
                  })
                : state.busy === 'pasting'
                  ? formatMessage({
                      id: getTranslation('pasteModal.pastingAction'),
                      defaultMessage: 'Pasting…',
                    })
                  : formatMessage({
                      id: getTranslation('pasteModal.pasteAction'),
                      defaultMessage: 'Paste into Form',
                    })}
            </Button>
          )}
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
