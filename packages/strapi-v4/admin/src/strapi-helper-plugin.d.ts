declare module '@strapi/helper-plugin' {
  export interface CMEditViewLayout {
    uid: string;
    attributes: Record<string, unknown>;
    options?: {
      draftAndPublish?: boolean;
    };
    pluginOptions?: {
      i18n?: {
        localized?: boolean;
      };
    };
    metadatas?: Record<string, unknown>;
    layouts?: Record<string, unknown>;
  }

  export interface CMComponentLayout {
    uid: string;
    attributes: Record<string, unknown>;
    info?: {
      displayName?: string;
    };
    metadatas?: Record<string, unknown>;
  }

  export interface CMEditViewDataManagerContextValue {
    modifiedData: Record<string, unknown>;
    initialData: Record<string, unknown>;
    layout: CMEditViewLayout;
    allLayoutData: {
      contentType: CMEditViewLayout;
      components: Record<string, CMComponentLayout>;
    };
    slug: string;
    isCreatingEntry: boolean;
    isSingleType: boolean;
    createActionAllowedFields?: string[];
    readActionAllowedFields?: string[];
    updateActionAllowedFields?: string[];
    hasDraftAndPublish?: boolean;
    status?: string;
    onChange: (
      event: {
        target: {
          name: string;
          value: unknown;
          type?: string;
        };
      },
      shouldSetInitialValue?: boolean,
    ) => void;
  }

  export function useCMEditViewDataManager(): CMEditViewDataManagerContextValue;

  export interface FetchClientResponse<TData = unknown> {
    data: TData;
  }

  export interface FetchClient {
    get: <TData = unknown>(url: string, config?: Record<string, unknown>) => Promise<FetchClientResponse<TData>>;
    post: <TData = unknown>(
      url: string,
      data?: unknown,
      config?: Record<string, unknown>,
    ) => Promise<FetchClientResponse<TData>>;
    put: <TData = unknown>(
      url: string,
      data?: unknown,
      config?: Record<string, unknown>,
    ) => Promise<FetchClientResponse<TData>>;
    del: <TData = unknown>(url: string, config?: Record<string, unknown>) => Promise<FetchClientResponse<TData>>;
  }

  export function useFetchClient(): FetchClient;

  export interface NotificationPayload {
    type?: 'info' | 'warning' | 'softWarning' | 'success';
    message: string | { id: string; defaultMessage: string; values?: Record<string, unknown> };
    title?: string | { id: string; defaultMessage: string };
    timeout?: number;
    blockTransition?: boolean;
  }

  export function useNotification(): (payload: NotificationPayload) => void;

  export interface RBACPermission {
    action: string;
    subject: string | null;
    properties?: Record<string, unknown>;
    conditions?: string[];
  }

  export interface UseRBACResult {
    allowedActions: Record<string, boolean>;
    isLoading: boolean;
    setIsLoading?: () => void;
  }

  export function useRBAC(
    permissionsToCheck?: Record<string, RBACPermission[]>,
    passedPermissions?: RBACPermission[],
  ): UseRBACResult;
}
