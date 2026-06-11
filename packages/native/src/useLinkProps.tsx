import {
  CommonActions,
  type FocusedRouteState,
  getPathFromState,
  type NavigationAction,
  type NavigationContainerRef,
  NavigationContainerRefContext,
  NavigationContext,
  NavigationFocusedRouteStateContext,
  type NavigationHelpers,
  NavigationHelpersContext,
  type NavigationProp,
  type NavigatorScreenParams,
  type ParamListBase,
  type RootParamList,
} from '@react-navigation/core';
import * as React from 'react';
import { type GestureResponderEvent, Platform } from 'react-native';
import useLatestCallback from 'use-latest-callback';

import { LinkingContext } from './LinkingContext';
import { useDeepStableValue } from './useDeepStableValue';

type RouteNames<ParamList extends {}> = Extract<keyof ParamList, string>;

type IsParamsOptional<Params> = keyof Params extends never
  ? undefined extends Params
    ? true
    : {} extends Params
      ? true
      : false
  : false;

type LinkScreenTargetProps<
  ParamList extends {},
  RouteName extends RouteNames<ParamList> = RouteNames<ParamList>,
> = {
  href?: string | undefined;
  action?: NavigationAction | undefined;
} & (RouteName extends unknown
  ? IsParamsOptional<ParamList[RouteName]> extends true
    ? { screen: RouteName; params?: ParamList[RouteName] | undefined }
    : { screen: RouteName; params: ParamList[RouteName] }
  : never);

type LinkPropsWithIn<ParamList extends {}> = string extends keyof ParamList
  ? LinkScreenTargetProps<ParamList> & { in: string }
  :
      | (LinkScreenTargetProps<ParamList> & {
          in: RouteNames<ParamList>;
        })
      | {
          [RouteName in keyof ParamList]: Exclude<
            ParamList[RouteName],
            undefined
          > extends NavigatorScreenParams<infer NestedParamList>
            ? LinkPropsWithIn<NestedParamList>
            : never;
        }[keyof ParamList];

export type LinkProps<
  ParamList extends {} = RootParamList,
  RouteName extends RouteNames<ParamList> = RouteNames<ParamList>,
> =
  | (LinkScreenTargetProps<ParamList, RouteName> & { in?: undefined })
  | {
      href?: string | undefined;
      action: NavigationAction;
      in?: undefined;
      screen?: undefined;
      params?: undefined;
    }
  | LinkPropsWithIn<ParamList>;

const NESTED_KEYS = ['payload', 'params', 'state', 'routes'] as const;
const NESTED_PARAMS_KEYS = ['params', 'state'] as const;
const NAVIGATE_ACTION_TYPES = [
  'NAVIGATE',
  'PUSH',
  'REPLACE',
  'POP_TO',
  'JUMP_TO',
];
/**
 * Nested params are tracked as consumed after handling
 * So navigating with same params again won't work
 * This can happen if the action or params are memoized
 * Or component hasn't re-renderd to re-create inline objects
 */
function clone<T>(value: T): T;
function clone(
  value: unknown,
  keys: typeof NESTED_KEYS | typeof NESTED_PARAMS_KEYS,
  clones: WeakMap<object, object>
): unknown;
function clone(
  value: unknown,
  keys: typeof NESTED_KEYS | typeof NESTED_PARAMS_KEYS = NESTED_KEYS,
  clones?: WeakMap<object, object>
): unknown {
  if (typeof value !== 'object' || value == null) {
    return value;
  }

  const existing = clones?.get(value);

  if (existing) {
    return existing;
  }

  const isArray = Array.isArray(value);

  if (
    keys === NESTED_PARAMS_KEYS &&
    'screen' in value &&
    typeof value.screen !== 'string' &&
    !(
      'state' in value &&
      typeof value.state === 'object' &&
      value.state != null &&
      'routes' in value.state &&
      Array.isArray(value.state.routes)
    )
  ) {
    return value;
  }

  let copy: object | undefined =
    keys === NESTED_PARAMS_KEYS ? { ...value } : undefined;

  clones ??= new WeakMap();
  clones.set(value, copy ?? value);

  for (const key of isArray ? value.keys() : keys) {
    const nested: unknown = Reflect.get(value, key);

    const cloned = clone(
      nested,
      key === 'params' ? NESTED_PARAMS_KEYS : NESTED_KEYS,
      clones
    );

    if (cloned !== nested) {
      copy ??= isArray ? [...value] : { ...value };
      clones.set(value, copy);

      Reflect.set(copy, key, cloned);
    }
  }

  return copy ?? value;
}

const getRouteFromAction = (
  action: NavigationAction | undefined,
  screens: Record<string, unknown> | undefined
) => {
  if (action === undefined || screens === undefined) {
    return undefined;
  }

  const { payload } = action;

  if (
    !NAVIGATE_ACTION_TYPES.includes(action.type) ||
    payload === undefined ||
    !('name' in payload) ||
    typeof payload.name !== 'string' ||
    !(payload.name in screens)
  ) {
    return undefined;
  }

  return {
    screen: payload.name,
    params:
      'params' in payload &&
      typeof payload.params === 'object' &&
      payload.params != null
        ? payload.params
        : undefined,
  };
};

const getStateForParent = (
  parent: string | undefined,
  targetState: FocusedRouteState,
  focusedRouteState: FocusedRouteState | undefined
): FocusedRouteState | undefined => {
  if (parent === undefined) {
    return targetState;
  }

  if (focusedRouteState === undefined) {
    return undefined;
  }

  const route = focusedRouteState.routes[0];

  const childState = getStateForParent(parent, targetState, route.state);

  if (childState !== undefined) {
    return {
      routes: [
        {
          ...route,
          state: childState,
        },
      ],
    };
  }

  if (route.name === parent) {
    return targetState;
  }

  return undefined;
};

/**
 * Hook to get props for an anchor tag so it can work with in page navigation.
 *
 * @param props.in Name of the current or parent screen whose navigator contains the target screen.
 * @param props.screen Name of the screen to navigate to (e.g. `'Feeds'`).
 * @param props.params Params to pass to the screen to navigate to (e.g. `{ sort: 'hot' }`).
 * @param props.href Optional absolute path to use for the href (e.g. `/feeds/hot`).
 * @param props.action Optional action to use for in-page navigation. By default, the path is parsed to an action based on linking config.
 */
export function useLinkProps<
  const ParamList extends {} = RootParamList,
  const RouteName extends RouteNames<ParamList> = RouteNames<ParamList>,
>({
  in: parent,
  screen,
  params,
  action,
  ...rest
}: LinkProps<NoInfer<ParamList>, RouteName>) {
  const root = React.use(NavigationContainerRefContext);

  let navigation:
    | NavigationHelpers<ParamListBase>
    | NavigationProp<ParamListBase>
    | NavigationContainerRef<ParamListBase>
    | undefined = React.use(NavigationContext);

  if (parent != null) {
    navigation = navigation?.getParent(parent);
  } else if (action != null) {
    const helpers = React.use(NavigationHelpersContext);

    // Handle custom actions in the immediate parent
    navigation = helpers ?? navigation ?? root;
  } else {
    // The ref dispatches in currently focused screen
    // So prefer the top-most navigator if available
    let parent = navigation?.getParent();

    while (parent !== undefined) {
      navigation = parent;
      parent = navigation.getParent();
    }

    navigation = navigation ?? root;
  }

  if (navigation == null) {
    if (parent != null) {
      throw new Error(
        `Couldn't find a navigation object for '${parent}' in current or any parent screens. Is your component inside the correct screen?`
      );
    }

    throw new Error(
      "Couldn't find a navigation object. Is your component inside NavigationContainer?"
    );
  }

  const { options } = React.use(LinkingContext);

  const target = useDeepStableValue(
    typeof screen === 'string'
      ? {
          screen,
          params:
            typeof params === 'object' && params != null ? params : undefined,
        }
      : Platform.OS === 'web'
        ? getRouteFromAction(action, options?.config?.screens)
        : undefined
  );

  const onPress = useLatestCallback(
    (
      e?:
        | React.MouseEvent<HTMLAnchorElement, MouseEvent>
        | GestureResponderEvent
    ) => {
      if (Platform.OS === 'web' && e) {
        // ignore clicks with modifier keys
        const hasModifierKey =
          ('metaKey' in e && e.metaKey) ||
          ('altKey' in e && e.altKey) ||
          ('ctrlKey' in e && e.ctrlKey) ||
          ('shiftKey' in e && e.shiftKey);

        // only handle left clicks
        const isLeftClick =
          'button' in e ? e.button == null || e.button === 0 : true;

        // let browser handle "target=_blank" etc.
        const isSelfTarget =
          e.currentTarget && 'target' in e.currentTarget
            ? [undefined, null, '', '_self'].includes(e.currentTarget.target)
            : true;

        // let the browser handle the interaction
        if (hasModifierKey || !isLeftClick || !isSelfTarget) {
          return;
        }
      }

      e?.preventDefault();

      let cloned: NavigationAction;

      if (action != null) {
        cloned = clone(action);
      } else {
        if (target == null) {
          throw new Error(
            "Couldn't find a screen to navigate to. Make sure to provide a screen name."
          );
        }

        cloned = clone(CommonActions.navigate(target.screen, target.params));

        if (parent != null) {
          cloned = {
            ...cloned,
            target: navigation.getState()?.key,
          };
        }
      }

      navigation.dispatch(cloned);
    }
  );

  const state =
    Platform.OS === 'web'
      ? React.use(NavigationFocusedRouteStateContext)
      : undefined;

  const href = React.useMemo(() => {
    if (Platform.OS !== 'web' || rest.href != null || target == null) {
      return rest.href;
    }

    const stateForParent = getStateForParent(
      parent,
      {
        routes: [
          {
            name: target.screen,
            params: target.params,
          },
        ],
      },
      state
    );

    if (stateForParent) {
      const getPath = options?.getPathFromState ?? getPathFromState;

      return getPath(stateForParent, options?.config);
    }

    return undefined;
  }, [
    rest.href,
    target,
    parent,
    state,
    options?.getPathFromState,
    options?.config,
  ]);

  return {
    href,
    role: 'link' as const,
    onPress,
  };
}
