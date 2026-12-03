import * as React from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  EmptyStateLayout,
  Flex,
  Modal,
  Searchbar,
  Typography,
} from '@strapi/design-system';
import { Duplicate } from '@strapi/icons';
import { useIntl } from 'react-intl';
import type { UseComponentCopierReturn } from '../hooks/useComponentCopier';
import { getTranslation } from '../utils/getTranslation';

export interface CopyModalProps {
  copier: UseComponentCopierReturn;
}

export function CopyModal({ copier }: CopyModalProps) {
  const { formatMessage } = useIntl();
  const { state, copyAvailability, sourceSlots, setSearchQuery, copySlotItem, closeModal } = copier;

  const isOpen = state.modal === 'copy';
  const query = state.searchQuery.trim().toLowerCase();

  const filteredSlots = React.useMemo(() => {
    if (!query) {
      return sourceSlots;
    }
    return sourceSlots.filter((item) => {
      return (
        item.componentUid.toLowerCase().includes(query) ||
        item.displayName.toLowerCase().includes(query) ||
        item.previewLabel.toLowerCase().includes(query) ||
        item.slotName.toLowerCase().includes(query)
      );
    });
  }, [sourceSlots, query]);

  const handleCopy = async (item: (typeof sourceSlots)[number]) => {
    const result = await copySlotItem({
      slotName: item.slotName,
      slotKind: item.slotKind,
      ...(item.index !== undefined ? { index: item.index } : {}),
      ...(item.slotKind === 'dynamiczone' ? { componentUid: item.componentUid } : {}),
    });
    if (result.ok) {
      closeModal();
    }
  };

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
              id: getTranslation('copyModal.title'),
              defaultMessage: 'Copy Component',
            })}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Flex direction="column" alignItems="stretch" gap={4}>
            {copyAvailability.warnUnsavedChanges && (
              <Alert
                variant="default"
                title={formatMessage({
                  id: getTranslation('copyModal.dirtyWarningTitle'),
                  defaultMessage: 'Unsaved edits detected',
                })}
              >
                {formatMessage({
                  id: getTranslation('copyModal.dirtyWarningBody'),
                  defaultMessage:
                    'Copy reads the last saved database version of this Source Entry. Save your edits first if you want them included.',
                })}
              </Alert>
            )}

            {state.lastError && <Alert variant="danger">{state.lastError}</Alert>}

            <Searchbar
              name="component-copier-search"
              value={state.searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery('')}
              clearLabel={formatMessage({
                id: getTranslation('copyModal.searchClear'),
                defaultMessage: 'Clear search',
              })}
              placeholder={formatMessage({
                id: getTranslation('copyModal.searchPlaceholder'),
                defaultMessage: 'Search by component UID, preview, or slot…',
              })}
            >
              {formatMessage({
                id: getTranslation('copyModal.searchPlaceholder'),
                defaultMessage: 'Search by component UID, preview, or slot…',
              })}
            </Searchbar>

            {sourceSlots.length === 0 ? (
              <EmptyStateLayout
                content={formatMessage({
                  id: getTranslation('copyModal.emptySlots'),
                  defaultMessage: 'No populated Component Slots found on this entry.',
                })}
              />
            ) : filteredSlots.length === 0 ? (
              <EmptyStateLayout
                content={formatMessage({
                  id: getTranslation('copyModal.emptySearch'),
                  defaultMessage: 'No components match your search.',
                })}
              />
            ) : (
              <Flex direction="column" alignItems="stretch" gap={2}>
                {filteredSlots.map((item) => (
                  <Box
                    key={item.key}
                    padding={3}
                    hasRadius
                    borderColor="neutral200"
                    background="neutral0"
                  >
                    <Flex justifyContent="space-between" alignItems="center" gap={3}>
                      <Flex direction="column" alignItems="flex-start" gap={1}>
                        <Flex gap={2} alignItems="center" wrap="wrap">
                          {item.index !== undefined && <Badge>#{item.index + 1}</Badge>}
                          <Typography variant="omega" fontWeight="bold">
                            {item.previewLabel}
                          </Typography>
                          <Badge>
                            {formatMessage({
                              id: getTranslation(`copyModal.slotKind.${item.slotKind}`),
                              defaultMessage: item.slotKind,
                            })}
                          </Badge>
                        </Flex>
                        <Typography variant="pi" textColor="neutral600">
                          {item.slotName} · {item.componentUid}
                        </Typography>
                        <Typography variant="pi" textColor="neutral500">
                          {formatMessage(
                            {
                              id: getTranslation('copyModal.counts'),
                              defaultMessage: '{nested} nested · {media} media · {relations} relations',
                            },
                            item.counts,
                          )}
                        </Typography>
                      </Flex>

                      <Button
                        size="S"
                        variant="secondary"
                        startIcon={<Duplicate />}
                        loading={state.busy === 'copying'}
                        disabled={state.busy !== 'idle'}
                        aria-label={`${formatMessage({
                          id: getTranslation('copyModal.copyAction'),
                          defaultMessage: 'Copy',
                        })} ${item.slotName}${item.index !== undefined ? ` #${item.index + 1}` : ''} ${item.componentUid}`}
                        onClick={() => void handleCopy(item)}
                      >
                        {state.busy === 'copying'
                          ? formatMessage({
                              id: getTranslation('copyModal.copyingAction'),
                              defaultMessage: 'Copying…',
                            })
                          : formatMessage({
                              id: getTranslation('copyModal.copyAction'),
                              defaultMessage: 'Copy',
                            })}
                      </Button>
                    </Flex>
                  </Box>
                ))}
              </Flex>
            )}
          </Flex>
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
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
