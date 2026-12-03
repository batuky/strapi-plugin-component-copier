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
