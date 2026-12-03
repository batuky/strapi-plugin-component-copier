import React from 'react';
import { useIntl } from 'react-intl';
import { Alert } from '@strapi/design-system';
import type { CopierWarning } from '@strapi-plugin-component-copier/core';
import enMessages from '../translations/en.json';
import type { CrossOriginPreviewInfo } from '../utils/external-refs';
import { getTrad } from '../utils/trad';

export interface CrossOriginWarningBannerProps {
  preview: CrossOriginPreviewInfo | null;
}

export const CrossOriginWarningBanner: React.FC<CrossOriginWarningBannerProps> = ({ preview }) => {
  const { formatMessage } = useIntl();

  if (!preview || !preview.isCrossOrigin) {
    return null;
  }

  const hasStrippedRefs = preview.strippedMediaCount > 0 || preview.strippedRelationCount > 0;

  return (
    <Alert
      variant="default"
      title={formatMessage({
        id: getTrad('pasteModal.crossOriginWarningTitle'),
        defaultMessage: enMessages['pasteModal.crossOriginWarningTitle'],
      })}
    >
      {hasStrippedRefs
        ? formatMessage(
            {
              id: getTrad('pasteModal.crossOriginWarningBody'),
              defaultMessage: enMessages['pasteModal.crossOriginWarningBody'],
            },
            {
              sourceOrigin: preview.sourceOrigin,
              currentOrigin: preview.currentOrigin,
              mediaCount: preview.strippedMediaCount,
              relationCount: preview.strippedRelationCount,
            },
          )
        : formatMessage(
            {
              id: getTrad('pasteModal.crossOriginWarningNoRefsBody'),
              defaultMessage: enMessages['pasteModal.crossOriginWarningNoRefsBody'],
            },
            {
              sourceOrigin: preview.sourceOrigin,
              currentOrigin: preview.currentOrigin,
            },
          )}
    </Alert>
  );
};

export interface PasteWarningsSummaryProps {
  warnings: CopierWarning[];
  onClose?: () => void;
}

export const PasteWarningsSummary: React.FC<PasteWarningsSummaryProps> = ({
  warnings,
  onClose,
}) => {
  const { formatMessage } = useIntl();

  if (warnings.length === 0) {
    return null;
  }

  return (
    <Alert
      variant="default"
      title={formatMessage(
        {
          id: getTrad('panel.pasteWarningsTitle'),
          defaultMessage: enMessages['panel.pasteWarningsTitle'],
        },
        { count: warnings.length },
      )}
      {...(onClose
        ? {
            closeLabel: formatMessage({
              id: getTrad('panel.dismissWarnings'),
              defaultMessage: enMessages['panel.dismissWarnings'],
            }),
            onClose,
          }
        : {})}
    >
      {warnings.map((warning, idx) => (
        <React.Fragment key={`${warning.code}-${warning.path ?? idx}`}>
          {idx > 0 && <br />}
          {warning.message}
        </React.Fragment>
      ))}
    </Alert>
  );
};
