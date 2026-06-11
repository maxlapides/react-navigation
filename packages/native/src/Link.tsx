import { type RootParamList, useTheme } from '@react-navigation/core';
import * as React from 'react';
import {
  type GestureResponderEvent,
  Platform,
  Text,
  type TextProps,
} from 'react-native';

import { type LinkProps, useLinkProps } from './useLinkProps';

type PressEvent =
  | React.MouseEvent<HTMLAnchorElement, MouseEvent>
  | GestureResponderEvent;

type LinkBaseProps = Omit<TextProps, 'disabled'> & {
  target?: string;
  onPress?: (e: PressEvent) => void;
  disabled?: boolean | undefined;
  children: React.ReactNode;
};

/**
 * Component to render link to another screen using a path.
 * Uses an anchor tag on the web.
 *
 * @param props.in Name of the current or parent screen whose navigator contains the target screen.
 * @param props.screen Name of the screen to navigate to (e.g. `'Feeds'`).
 * @param props.params Params to pass to the screen to navigate to (e.g. `{ sort: 'hot' }`).
 * @param props.href Optional absolute path to use for the href (e.g. `/feeds/hot`).
 * @param props.action Optional action to use for in-page navigation. By default, the path is parsed to an action based on linking config.
 * @param props.children Child elements to render the content.
 */
export function Link<
  const ParamList extends {} = RootParamList,
  const RouteName extends Extract<keyof ParamList, string> = Extract<
    keyof ParamList,
    string
  >,
>({
  in: parent,
  screen,
  params,
  action,
  href,
  style,
  target,
  ...rest
}: LinkProps<NoInfer<ParamList>, RouteName> & LinkBaseProps) {
  const { colors, fonts } = useTheme();

  // @ts-expect-error: destructuring loses the relationship between target props
  const props = useLinkProps({ in: parent, screen, params, action, href });

  const onPress = (e: PressEvent) => {
    if (rest.disabled) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if ('onPress' in rest) {
      rest.onPress?.(e);
    }

    // Let user prevent default behavior
    if (!e.defaultPrevented) {
      props.onPress(e);
    }
  };

  return React.createElement(Text, {
    ...props,
    ...rest,
    ...Platform.select({
      web: {
        'aria-disabled': rest.disabled,
        onAuxClick: rest.disabled
          ? (e: React.MouseEvent<HTMLAnchorElement, MouseEvent>) => {
              e.preventDefault();
              e.stopPropagation();
            }
          : undefined,
        onClick: onPress,
        hrefAttrs: { target },
      },
      default: { onPress },
    }),
    style: [{ color: colors.primary }, fonts.regular, style],
  });
}
