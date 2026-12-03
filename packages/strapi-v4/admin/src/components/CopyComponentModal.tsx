import React from 'react';
import { useIntl } from 'react-intl';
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
  TextInput,
  Typography,
} from '@strapi/design-system';
import { Duplicate, Search } from '@strapi/icons';
import type { SlotKind } from '@strapi-plugin-component-copier/core';
import type { CopyableSlotBlock } from '../hooks/useComponentCopier';
import enMessages from '../translations/en.json';
import { getTrad } from '../utils/trad';

export interface CopyComponentModalProps {
  isDirty: boolean;
  isCopying: boolean;
  searchQuery: string;
  blocks: CopyableSlotBlock[];
  totalBlockCount: number;
  lastError: string | null;
  onSearchChange: (query: string) => void;
  onCopyBlock: (
    slotName: string,
    slotKind: SlotKind,
    index?: number,
    componentUid?: string,
  ) => void;
  onClose: () => void;
}

export const CopyComponentModal: React.FC<CopyComponentModalProps> = ({
  isDirty,
  isCopying,
  searchQuery,
  blocks,
  totalBlockCount,
  lastError,
  onSearchChange,
  onCopyBlock,
  onClose,
}) => {
  const { formatMessage } = useIntl();

  return (
    <ModalLayout onClose={onClose} labelledBy="component-copier-copy-title">
      <ModalHeader>
        <Typography
          fontWeight="bold"
          textColor="neutral800"
          as="h2"
          id="component-copier-copy-title"
        >
          {formatMessage({
            id: getTrad('copyModal.title'),
            defaultMessage: enMessages['copyModal.title'],
          })}
        </Typography>
      </ModalHeader>

      <ModalBody>
        <Flex direction="column" alignItems="stretch" gap={4}>
          {isDirty && (
            <Alert
              variant="default"
              title={formatMessage({
                id: getTrad('copyModal.dirtyWarningTitle'),
                defaultMessage: enMessages['copyModal.dirtyWarningTitle'],
              })}
            >
              {formatMessage({
                id: getTrad('copyModal.dirtyWarningBody'),
                defaultMessage: enMessages['copyModal.dirtyWarningBody'],
              })}
            </Alert>
          )}

          {lastError && (
            <Alert variant="danger" title="Error">
              {lastError}
            </Alert>
          )}

          <TextInput
            name="component-copier-search"
            label={formatMessage({
              id: getTrad('copyModal.searchLabel'),
              defaultMessage: enMessages['copyModal.searchLabel'],
            })}
            placeholder={formatMessage({
              id: getTrad('copyModal.searchPlaceholder'),
              defaultMessage: enMessages['copyModal.searchPlaceholder'],
            })}
            value={searchQuery}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
              onSearchChange(event.target.value)
            }
            startAction={<Search aria-hidden />}
          />

          {totalBlockCount === 0 ? (
            <Box padding={4} background="neutral100" hasRadius>
              <Typography textColor="neutral600">
                {formatMessage({
                  id: getTrad('copyModal.emptySlot'),
                  defaultMessage: enMessages['copyModal.emptySlot'],
                })}
              </Typography>
            </Box>
          ) : blocks.length === 0 ? (
            <Box padding={4} background="neutral100" hasRadius>
              <Typography textColor="neutral600">
                {formatMessage(
                  {
                    id: getTrad('copyModal.noMatches'),
                    defaultMessage: enMessages['copyModal.noMatches'],
                  },
                  { query: searchQuery },
                )}
              </Typography>
            </Box>
          ) : (
            <Flex direction="column" alignItems="stretch" gap={2}>
              {blocks.map((block) => {
                const kindKey =
                  block.slotKind === 'single'
                    ? 'slotKind.single'
                    : block.slotKind === 'repeatable'
                      ? 'slotKind.repeatable'
                      : 'slotKind.dynamiczone';
                return (
                  <Box
                    key={`${block.slotName}-${block.slotKind}-${block.index ?? 'single'}`}
                    padding={3}
                    background="neutral100"
                    borderColor="neutral200"
                    hasRadius
                  >
                    <Flex justifyContent="space-between" alignItems="center" gap={3}>
                      <Flex direction="column" alignItems="flex-start" gap={1}>
                        <Flex alignItems="center" gap={2} wrap="wrap">
                          {block.index !== undefined ? (
                            <Badge>{`#${block.index + 1}`}</Badge>
                          ) : (
                            <Badge active>
                              {formatMessage({
                                id: getTrad(kindKey),
                                defaultMessage: enMessages[kindKey],
                              })}
                            </Badge>
                          )}
                          <Typography fontWeight="bold" textColor="neutral800">
                            {block.previewLabel}
                          </Typography>
                          <Badge>
                            {block.slotName}
                          </Badge>
                        </Flex>
                        <Flex alignItems="center" gap={2} wrap="wrap">
                          <Typography variant="pi" textColor="neutral600">
                            {block.componentUid}
                          </Typography>
                          {block.index !== undefined && (
                            <Typography variant="pi" textColor="neutral500">
                              {formatMessage({
                                id: getTrad(kindKey),
                                defaultMessage: enMessages[kindKey],
                              })}
                            </Typography>
                          )}
                          <Typography variant="pi" textColor="neutral500">
                            {formatMessage(
                              {
                                id: getTrad('copyModal.counts'),
                                defaultMessage: enMessages['copyModal.counts'],
                              },
                              block.counts,
                            )}
                          </Typography>
                        </Flex>
                      </Flex>

                      <Button
                        variant="secondary"
                        size="S"
                        startIcon={<Duplicate />}
                        loading={isCopying}
                        disabled={isCopying}
                        onClick={() =>
                          onCopyBlock(
                            block.slotName,
                            block.slotKind,
                            block.index,
                            block.slotKind === 'dynamiczone' ? block.componentUid : undefined,
                          )
                        }
                      >
                        {formatMessage({
                          id: getTrad(isCopying ? 'copyModal.copying' : 'copyModal.copyAction'),
                          defaultMessage:
                            enMessages[isCopying ? 'copyModal.copying' : 'copyModal.copyAction'],
                        })}
                      </Button>
                    </Flex>
                  </Box>
                );
              })}
            </Flex>
          )}
        </Flex>
      </ModalBody>

      <ModalFooter
        endActions={
          <Button variant="tertiary" onClick={onClose}>
            {formatMessage({
              id: getTrad('copyModal.close'),
              defaultMessage: enMessages['copyModal.close'],
            })}
          </Button>
        }
      />
    </ModalLayout>
  );
};
