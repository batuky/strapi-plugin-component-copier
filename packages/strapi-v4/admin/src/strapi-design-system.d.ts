declare module '@strapi/design-system' {
  import type React from 'react';

  export interface CommonBoxProps {
    children?: React.ReactNode;
    as?: React.ElementType;
    padding?: number | number[];
    paddingTop?: number;
    paddingBottom?: number;
    paddingLeft?: number;
    paddingRight?: number;
    background?: string;
    borderColor?: string;
    hasRadius?: boolean;
    shadow?: string;
    width?: string | number;
    'aria-label'?: string;
    [key: string]: unknown;
  }

  export const Alert: React.ComponentType<
    {
      children?: React.ReactNode;
      variant?: 'default' | 'success' | 'danger';
      title?: string;
      closeLabel?: string;
      onClose?: () => void;
    } & Record<string, unknown>
  >;

  export const Badge: React.ComponentType<
    {
      children?: React.ReactNode;
      active?: boolean;
      size?: 'S' | 'M';
    } & Record<string, unknown>
  >;

  export const Box: React.ComponentType<CommonBoxProps>;

  export const Button: React.ComponentType<
    React.ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: 'default' | 'secondary' | 'tertiary' | 'danger' | 'danger-light' | 'ghost';
      size?: 'S' | 'L';
      startIcon?: React.ReactNode;
      endIcon?: React.ReactNode;
      fullWidth?: boolean;
      loading?: boolean;
    } & Record<string, unknown>
  >;

  export const Checkbox: React.ComponentType<
    {
      children?: React.ReactNode;
      name?: string;
      id?: string;
      value?: boolean;
      indeterminate?: boolean;
      disabled?: boolean;
      hint?: string;
      error?: string;
      onValueChange?: (value: boolean) => void;
    } & Record<string, unknown>
  >;

  export const Divider: React.ComponentType<Record<string, unknown>>;

  export const Flex: React.ComponentType<
    CommonBoxProps & {
      direction?: 'row' | 'column' | 'row-reverse' | 'column-reverse';
      alignItems?: string;
      justifyContent?: string;
      gap?: number;
      wrap?: string;
    }
  >;

  export const IconButton: React.ComponentType<
    {
      label?: string;
      'aria-label'?: string;
      icon?: React.ReactNode;
      children?: React.ReactNode;
      disabled?: boolean;
      noBorder?: boolean;
      variant?: 'tertiary' | 'secondary';
      size?: 'S' | 'M' | 'L';
      onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
    } & Record<string, unknown>
  >;

  export const ModalLayout: React.ComponentType<
    {
      children?: React.ReactNode;
      onClose: () => void;
      labelledBy: string;
    } & Record<string, unknown>
  >;

  export const ModalHeader: React.ComponentType<{ children?: React.ReactNode } & Record<string, unknown>>;
  export const ModalBody: React.ComponentType<{ children?: React.ReactNode } & Record<string, unknown>>;
  export const ModalFooter: React.ComponentType<
    {
      startActions?: React.ReactNode;
      endActions?: React.ReactNode;
    } & Record<string, unknown>
  >;

  export const RadioGroup: React.ComponentType<
    {
      children?: React.ReactNode;
      labelledBy: string;
      name: string;
      value?: string;
      onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
    } & Record<string, unknown>
  >;

  export const Radio: React.ComponentType<
    {
      children?: React.ReactNode;
      value: string;
      disabled?: boolean;
    } & Record<string, unknown>
  >;

  export const TabGroup: React.ComponentType<
    {
      children?: React.ReactNode;
      id?: string;
      label: string;
      initialSelectedTabIndex?: number;
      selectedTabIndex?: number;
      onTabChange?: (index: number) => void;
      variant?: 'simple';
    } & Record<string, unknown>
  >;

  export const Tabs: React.ComponentType<{ children?: React.ReactNode } & Record<string, unknown>>;
  export const Tab: React.ComponentType<
    {
      children?: React.ReactNode;
      disabled?: boolean;
      hasError?: boolean;
    } & Record<string, unknown>
  >;
  export const TabPanels: React.ComponentType<
    { children?: React.ReactNode } & Record<string, unknown>
  >;
  export const TabPanel: React.ComponentType<
    { children?: React.ReactNode } & Record<string, unknown>
  >;

  export const Textarea: React.ComponentType<
    {
      name: string;
      id?: string;
      label?: string;
      placeholder?: string;
      hint?: string;
      error?: string;
      value?: string;
      readOnly?: boolean;
      disabled?: boolean;
      onChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
    } & Record<string, unknown>
  >;

  export const TextInput: React.ComponentType<
    {
      name: string;
      label?: string;
      placeholder?: string;
      value?: string;
      onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
      startAction?: React.ReactNode;
      endAction?: React.ReactNode;
    } & Record<string, unknown>
  >;

  export const Tooltip: React.ComponentType<
    {
      children: React.ReactNode;
      description?: string;
      label?: string;
      position?: string;
    } & Record<string, unknown>
  >;

  export const Typography: React.ComponentType<
    {
      children?: React.ReactNode;
      as?: React.ElementType;
      id?: string;
      htmlFor?: string;
      variant?: string;
      fontWeight?: string;
      textColor?: string;
    } & Record<string, unknown>
  >;

  export const ThemeProvider: React.ComponentType<{
    theme: Record<string, unknown>;
    children?: React.ReactNode;
  }>;

  export const lightTheme: Record<string, unknown>;
}
