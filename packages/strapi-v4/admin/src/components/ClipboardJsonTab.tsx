import React, { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import styled from 'styled-components';
import { Alert, Box, Button, Divider, Flex, Textarea, Typography } from '@strapi/design-system';
import { Check, Duplicate, Upload } from '@strapi/icons';
import type {
  ClipboardItemV1,
  ImportClipboardJsonResult,
} from '@strapi-plugin-component-copier/core';
import enMessages from '../translations/en.json';
import { getTrad } from '../utils/trad';

const StyledSelect = styled.select`
  width: 100%;
  padding: 8px 12px;
  border-radius: 4px;
  border: 1px solid ${({ theme }) => theme.colors.neutral200};
  background: ${({ theme }) => theme.colors.neutral0};
  color: ${({ theme }) => theme.colors.neutral800};
  font-size: 0.875rem;
`;

export interface ClipboardJsonTabProps {
  history: ClipboardItemV1[];
  selectedClipId: string | null;
  onExportJson: (clipId: string) => string | null;
  onImportJson: (json: string) => ImportClipboardJsonResult;
  onImported: () => void;
}

export const ClipboardJsonTab: React.FC<ClipboardJsonTabProps> = ({
  history,
  selectedClipId,
  onExportJson,
  onImportJson,
  onImported,
}) => {
  const { formatMessage } = useIntl();
  const [exportClipId, setExportClipId] = useState<string>(
    selectedClipId ?? history[0]?.clipId ?? '',
  );
  const [copiedJson, setCopiedJson] = useState(false);
  const [importInput, setImportInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedClipId && history.some((item) => item.clipId === selectedClipId)) {
      setExportClipId(selectedClipId);
    } else if (!history.some((item) => item.clipId === exportClipId)) {
      setExportClipId(history[0]?.clipId ?? '');
    }
  }, [selectedClipId, history, exportClipId]);

  const exportedJson = exportClipId ? (onExportJson(exportClipId) ?? '') : '';

  const handleCopyJson = async () => {
    if (!exportedJson) {
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(exportedJson);
      }
      setCopiedJson(true);
    } catch {
      setCopiedJson(false);
    }
  };

  const handleImport = () => {
    const trimmed = importInput.trim();
    if (!trimmed) {
      setImportError(
        formatMessage({
          id: getTrad('jsonTab.importEmptyError'),
          defaultMessage: enMessages['jsonTab.importEmptyError'],
        }),
      );
      return;
    }
    const result = onImportJson(trimmed);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    setImportError(null);
    setImportInput('');
    onImported();
  };

  return (
    <Box paddingTop={4}>
      <Flex direction="column" alignItems="stretch" gap={4}>
        <Flex direction="column" alignItems="stretch" gap={2}>
          <Typography variant="sigma" textColor="neutral600">
            {formatMessage({
              id: getTrad('jsonTab.exportHeading'),
              defaultMessage: enMessages['jsonTab.exportHeading'],
            })}
          </Typography>

          {history.length === 0 ? (
            <Typography variant="pi" textColor="neutral600">
              {formatMessage({
                id: getTrad('jsonTab.exportEmpty'),
                defaultMessage: enMessages['jsonTab.exportEmpty'],
              })}
            </Typography>
          ) : (
            <>
              {history.length > 1 && (
                <Flex direction="column" alignItems="stretch" gap={1}>
                  <Typography
                    as="label"
                    htmlFor="component-copier-export-select"
                    variant="pi"
                    fontWeight="bold"
                    textColor="neutral800"
                  >
                    {formatMessage({
                      id: getTrad('jsonTab.exportSelectLabel'),
                      defaultMessage: enMessages['jsonTab.exportSelectLabel'],
                    })}
                  </Typography>
                  <StyledSelect
                    id="component-copier-export-select"
                    value={exportClipId}
                    onChange={(event) => {
                      setExportClipId(event.target.value);
                      setCopiedJson(false);
                    }}
                  >
                    {history.map((clip) => (
                      <option key={clip.clipId} value={clip.clipId}>
                        {`${clip.previewLabel} (${clip.componentUid})`}
                      </option>
                    ))}
                  </StyledSelect>
                </Flex>
              )}

              <Textarea
                name="component-copier-export-json"
                label={formatMessage({
                  id: getTrad('jsonTab.exportTextareaLabel'),
                  defaultMessage: enMessages['jsonTab.exportTextareaLabel'],
                })}
                value={exportedJson}
                readOnly
              />

              <Flex justifyContent="flex-end">
                <Button
                  variant="secondary"
                  size="S"
                  startIcon={copiedJson ? <Check /> : <Duplicate />}
                  onClick={() => {
                    void handleCopyJson();
                  }}
                >
                  {formatMessage({
                    id: getTrad(copiedJson ? 'jsonTab.copiedJsonButton' : 'jsonTab.copyJsonButton'),
                    defaultMessage:
                      enMessages[copiedJson ? 'jsonTab.copiedJsonButton' : 'jsonTab.copyJsonButton'],
                  })}
                </Button>
              </Flex>
            </>
          )}
        </Flex>

        <Divider />

        <Flex direction="column" alignItems="stretch" gap={2}>
          <Typography variant="sigma" textColor="neutral600">
            {formatMessage({
              id: getTrad('jsonTab.importHeading'),
              defaultMessage: enMessages['jsonTab.importHeading'],
            })}
          </Typography>

          {importError && (
            <Alert
              variant="danger"
              title={formatMessage({
                id: getTrad('jsonTab.importErrorTitle'),
                defaultMessage: enMessages['jsonTab.importErrorTitle'],
              })}
            >
              {importError}
            </Alert>
          )}

          <Textarea
            name="component-copier-import-json"
            label={formatMessage({
              id: getTrad('jsonTab.importTextareaLabel'),
              defaultMessage: enMessages['jsonTab.importTextareaLabel'],
            })}
            placeholder={formatMessage({
              id: getTrad('jsonTab.importPlaceholder'),
              defaultMessage: enMessages['jsonTab.importPlaceholder'],
            })}
            value={importInput}
            onChange={(event) => {
              setImportInput(event.target.value);
              if (importError) {
                setImportError(null);
              }
            }}
          />

          <Flex justifyContent="flex-end">
            <Button
              variant="secondary"
              size="S"
              startIcon={<Upload />}
              onClick={handleImport}
            >
              {formatMessage({
                id: getTrad('jsonTab.importButton'),
                defaultMessage: enMessages['jsonTab.importButton'],
              })}
            </Button>
          </Flex>
        </Flex>
      </Flex>
    </Box>
  );
};
