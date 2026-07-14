import {
  getDefaultHeaderHeight,
  getHeaderTitle,
  HeaderBackContext,
  HeaderHeightContext,
  HeaderShownContext,
  useFrameSize,
} from '@react-navigation/elements';
import {
  ActivityView,
  SafeAreaProviderCompat,
} from '@react-navigation/elements/internal';
import {
  MaterialSymbol,
  NavigationProvider,
  type ParamListBase,
  type Route,
  StackActions,
  type StackNavigationState,
  usePreventRemoveContext,
  useTheme,
} from '@react-navigation/native';
import * as React from 'react';
import {
  Animated,
  type ColorValue,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FormSheet,
  Stack,
  type StackHeaderConfigProps,
  type StackHeaderConfigRef,
  type StackHeaderMenuElementIOS,
  type StackHeaderMenuIOS,
  type StackHeaderToolbarMenuElementOptionsAndroid,
} from 'react-native-screens/experimental';

import type {
  NativeStackDescriptor,
  NativeStackDescriptorMap,
  NativeStackHeaderBackIcon,
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
  NativeStackHeaderToolbarMenu,
  NativeStackHeaderToolbarMenuElement,
  NativeStackHeaderToolbarMenuElementOptions,
  NativeStackHeaderToolbarMenuRef,
  NativeStackNavigationHelpers,
} from '../types';
import { AnimatedHeaderHeightContext } from '../utils/useAnimatedHeaderHeight';
import { useDismissedRouteError } from '../utils/useDismissedRouteError';
import { useInvalidPreventRemoveError } from '../utils/useInvalidPreventRemoveError';

type Props = {
  state: StackNavigationState<ParamListBase>;
  navigation: NativeStackNavigationHelpers;
  descriptors: NativeStackDescriptorMap;
};

type StackHeaderConfigAndroid = NonNullable<StackHeaderConfigProps['android']>;
type StackHeaderConfigIOS = NonNullable<StackHeaderConfigProps['ios']>;
type StackHeaderItemIOS = NonNullable<
  StackHeaderConfigIOS['leadingItems']
>[number];
type StackHeaderToolbarMenuAndroid = NonNullable<
  StackHeaderConfigAndroid['toolbarMenu']
>;
type StackHeaderToolbarMenuElementAndroid = NonNullable<
  StackHeaderToolbarMenuAndroid['children']
>[number];

type RouteGroup = {
  routes: Route<string>[];
  sheetRoute?: Route<string> | undefined;
};

type NativeStackViewState = {
  previous: {
    index: number;
    routes: Route<string>[];
    descriptors: NativeStackDescriptorMap;
  };
  popped: {
    route: Route<string>;
    descriptor: NativeStackDescriptor | undefined;
  }[];
  nativelyDismissedRouteKeys: string[];
};

type NativeStackViewStateAction =
  | {
      type: 'SYNC_STATE';
      index: number;
      routes: Route<string>[];
      descriptors: NativeStackDescriptorMap;
    }
  | { type: 'REMOVE_POPPED_ROUTE'; key: string }
  | { type: 'ADD_NATIVELY_DISMISSED_ROUTES'; keys: string[] };

function reducer(
  state: NativeStackViewState,
  action: NativeStackViewStateAction
) {
  switch (action.type) {
    case 'SYNC_STATE': {
      const routeKeys = action.routes.map((route) => route.key);

      let popped = state.popped;
      let nativelyDismissedRouteKeys = state.nativelyDismissedRouteKeys;

      if (action.routes !== state.previous.routes) {
        // Routes removed by JS need to stay rendered so screens can animate the native pop.
        // Routes already dismissed by native shouldn't be added here,
        // otherwise screens would try to pop them a second time and crash.
        const previousActiveRoutes = state.previous.routes.slice(
          0,
          state.previous.index + 1
        );

        const nextPoppedRoutes = previousActiveRoutes.filter((r) => {
          if (routeKeys.includes(r.key)) {
            return false;
          }

          if (popped.some((p) => p.route.key === r.key)) {
            return false;
          }

          if (nativelyDismissedRouteKeys.includes(r.key)) {
            return false;
          }

          return true;
        });

        // Keep removed JS-driven routes around until screens tells us the native
        // pop finished via onDismiss.
        if (nextPoppedRoutes.length > 0) {
          popped = [
            ...popped,
            ...nextPoppedRoutes.map((r) => ({
              route: r,
              descriptor:
                action.descriptors[r.key] || state.previous.descriptors[r.key],
            })),
          ];
        }

        // Once native-dismissed routes have left navigation state, stop tracking them.
        if (nativelyDismissedRouteKeys.length > 0) {
          const nextNativelyDismissedRouteKeys =
            nativelyDismissedRouteKeys.filter((key) => routeKeys.includes(key));

          if (
            nextNativelyDismissedRouteKeys.length !==
            nativelyDismissedRouteKeys.length
          ) {
            nativelyDismissedRouteKeys = nextNativelyDismissedRouteKeys;
          }
        }
      }

      if (
        action.index === state.previous.index &&
        action.routes === state.previous.routes &&
        action.descriptors === state.previous.descriptors &&
        popped === state.popped &&
        nativelyDismissedRouteKeys === state.nativelyDismissedRouteKeys
      ) {
        return state;
      }

      return {
        previous: {
          index: action.index,
          routes: action.routes,
          descriptors: action.descriptors,
        },
        popped,
        nativelyDismissedRouteKeys,
      };
    }

    case 'REMOVE_POPPED_ROUTE': {
      const popped = state.popped.filter((p) => p.route.key !== action.key);

      return popped.length === state.popped.length
        ? state
        : {
            ...state,
            popped,
          };
    }

    case 'ADD_NATIVELY_DISMISSED_ROUTES': {
      const keys = action.keys.filter(
        (key) => !state.nativelyDismissedRouteKeys.includes(key)
      );

      return keys.length === 0
        ? state
        : {
            ...state,
            nativelyDismissedRouteKeys: [
              ...state.nativelyDismissedRouteKeys,
              ...keys,
            ],
          };
    }
  }
}

export function NativeStackView({ state, navigation, descriptors }: Props) {
  const { colors } = useTheme();

  const parentHeaderBack = React.use(HeaderBackContext);

  const { preventedRoutes } = usePreventRemoveContext();
  const { setNextDismissedKey } = useDismissedRouteError(state);
  const presentedFormSheetKeys = React.useRef(new Set<string>());

  useInvalidPreventRemoveError(descriptors);

  const [viewState, dispatchViewState] = React.useReducer(reducer, {
    previous: {
      index: state.index,
      routes: state.routes,
      descriptors,
    },
    popped: [],
    nativelyDismissedRouteKeys: [],
  });

  if (
    state.index !== viewState.previous.index ||
    state.routes !== viewState.previous.routes ||
    descriptors !== viewState.previous.descriptors
  ) {
    dispatchViewState({
      type: 'SYNC_STATE',
      index: state.index,
      routes: state.routes,
      descriptors,
    });
  }

  const activeRoutes = state.routes.slice(0, state.index + 1);
  const detachedRoutes = state.routes.slice(state.index + 1);

  const routes = [
    ...activeRoutes,
    ...viewState.popped.map((p) => p.route),
    ...detachedRoutes,
  ];

  const getDescriptor = (route: Route<string>) => {
    const descriptor =
      descriptors[route.key] ||
      viewState.popped.find((p) => p.route.key === route.key)?.descriptor;

    if (descriptor == null) {
      throw new Error(
        `Couldn't find descriptor for route ${route.name} (${route.key}). This is likely a bug.`
      );
    }

    return descriptor;
  };

  const routeGroups: RouteGroup[] = [{ routes: [] }];

  for (const route of routes) {
    if (
      (Platform.OS === 'android' || Platform.OS === 'ios') &&
      getDescriptor(route).options.presentation === 'formSheet'
    ) {
      routeGroups.push({ routes: [route], sheetRoute: route });
    } else {
      const group = routeGroups.at(-1);

      if (group == null) {
        throw new Error('Could not find a route group. This is likely a bug.');
      }

      group.routes.push(route);
    }
  }

  const renderScreen = (route: Route<string>, isFormSheetRoute: boolean) => {
    const descriptor = getDescriptor(route);

    const {
      header,
      headerShown,
      headerLeft,
      headerRight,
      headerTitle,
      headerBackTitle,
      headerBackIcon,
      headerBackButtonTintColorFocused,
      headerBackButtonTintColorPressed,
      headerBackVisible,
      headerBackground,
      headerBackgroundCollapseMode,
      headerTransparent,
      headerLargeTitleEnabled,
      headerLargeSubtitle,
      headerSubtitle,
      headerTintColor,
      headerType,
      headerScrollFlagEnterAlways,
      headerScrollFlagEnterAlwaysCollapsed,
      headerScrollFlagExitUntilCollapsed,
      headerScrollFlagScroll,
      headerScrollFlagSnap,
      unstable_headerToolbarMenu,
      unstable_headerToolbarMenuGroupDividerEnabled,
      unstable_headerLeftItems: headerLeftItems,
      unstable_headerRightItems: headerRightItems,
      inactiveBehavior = 'pause',
    } = descriptor.options;

    const index = state.routes.findIndex((r) => r.key === route.key);

    const isPopped = viewState.popped.some((p) => p.route.key === route.key);
    const isDetached = detachedRoutes.some((r) => r.key === route.key);
    const isFocused = index === state.index;
    const isBeforeLast = index === activeRoutes.length - 2;
    const shouldEmitScreenTransition = () =>
      !isFormSheetRoute ||
      (!isPopped && presentedFormSheetKeys.current.has(route.key));

    const previousKey = index > 0 ? activeRoutes[index - 1]?.key : undefined;
    const previousDescriptor = previousKey
      ? descriptors[previousKey]
      : undefined;

    const isRemovePrevented = preventedRoutes[route.key]?.preventRemove;

    const hasCustomHeader = header !== undefined;

    const headerTitleText = getHeaderTitle(descriptor.options, route.name);

    const previousHeaderTitle =
      previousDescriptor != null
        ? getHeaderTitle(
            previousDescriptor.options,
            previousDescriptor.route.name
          )
        : undefined;

    const canGoBack = previousDescriptor != null || parentHeaderBack != null;
    const headerBack = canGoBack
      ? {
          href: undefined,
          title: previousHeaderTitle ?? parentHeaderBack?.title,
        }
      : undefined;

    const headerLeftElement = hasCustomHeader
      ? null
      : headerLeft?.({
          tintColor: headerTintColor,
          canGoBack,
          label: headerBackTitle ?? headerBack?.title,
          href: undefined,
        });

    const headerTitleElement =
      !hasCustomHeader && typeof headerTitle === 'function'
        ? headerTitle({
            tintColor: headerTintColor,
            children: headerTitleText,
          })
        : null;

    const headerSubtitleElement =
      !hasCustomHeader && typeof headerSubtitle === 'function'
        ? headerSubtitle({
            tintColor: headerTintColor,
            children: '',
          })
        : null;

    const headerLargeSubtitleElement =
      !hasCustomHeader && typeof headerLargeSubtitle === 'function'
        ? headerLargeSubtitle({
            tintColor: headerTintColor,
            children: '',
          })
        : null;

    const headerRightElement = hasCustomHeader
      ? null
      : headerRight?.({
          tintColor: headerTintColor,
          canGoBack,
        });

    const nativeHeaderLeftItems =
      !hasCustomHeader && Platform.OS === 'ios'
        ? headerLeftItems?.({
            tintColor: headerTintColor,
            canGoBack,
          })
        : undefined;

    const nativeHeaderRightItems =
      !hasCustomHeader && Platform.OS === 'ios'
        ? headerRightItems?.({
            tintColor: headerTintColor,
            canGoBack,
          })
        : undefined;

    const usesHeaderLeftElement =
      nativeHeaderLeftItems == null && headerLeftElement != null;
    const usesHeaderRightElement =
      nativeHeaderRightItems == null && headerRightElement != null;

    const headerBackgroundElement =
      Platform.OS === 'android' &&
      headerBackground != null &&
      !hasCustomHeader &&
      headerShown !== false
        ? headerBackground()
        : null;

    const headerConfig: StackHeaderConfigProps = {
      title: headerTitleElement == null ? headerTitleText : undefined,
      subtitle: typeof headerSubtitle === 'string' ? headerSubtitle : undefined,
      hidden: hasCustomHeader || headerShown === false,
      transparent: headerBackground != null || headerTransparent,
      backButtonHidden:
        headerBackVisible === false ||
        !canGoBack ||
        (usesHeaderLeftElement && headerBackVisible !== true),
      android: {
        type: headerType,
        backgroundSubview:
          headerBackgroundElement != null
            ? {
                collapseMode: headerBackgroundCollapseMode,
                render: () => <>{headerBackgroundElement}</>,
              }
            : undefined,
        leadingSubview: usesHeaderLeftElement
          ? { render: () => <>{headerLeftElement}</> }
          : undefined,
        centerSubview:
          headerTitleElement != null
            ? { render: () => <>{headerTitleElement}</> }
            : undefined,
        trailingSubview: usesHeaderRightElement
          ? { render: () => <>{headerRightElement}</> }
          : undefined,
        backButtonTintColorNormal:
          headerTintColor ??
          (headerBackButtonTintColorPressed != null ||
          headerBackButtonTintColorFocused != null
            ? colors.text
            : undefined),
        backButtonTintColorPressed: headerBackButtonTintColorPressed,
        backButtonTintColorFocused: headerBackButtonTintColorFocused,
        backButtonIcon: headerBackIcon
          ? Platform.OS === 'android'
            ? getAndroidBackButtonIcon(
                headerBackIcon,
                headerTintColor ?? colors.text
              )
            : undefined
          : undefined,
        scrollFlagScroll: headerScrollFlagScroll,
        scrollFlagEnterAlways: headerScrollFlagEnterAlways,
        scrollFlagEnterAlwaysCollapsed: headerScrollFlagEnterAlwaysCollapsed,
        scrollFlagExitUntilCollapsed: headerScrollFlagExitUntilCollapsed,
        scrollFlagSnap: headerScrollFlagSnap,
        toolbarMenu:
          Platform.OS === 'android' && unstable_headerToolbarMenu != null
            ? getAndroidToolbarMenu(
                unstable_headerToolbarMenu,
                headerTintColor ?? colors.text
              )
            : undefined,
        toolbarMenuGroupDividerEnabled:
          unstable_headerToolbarMenuGroupDividerEnabled,
      },
      ios: {
        subtitleItem:
          headerSubtitleElement != null
            ? {
                id: 'header-subtitle',
                render: () => <>{headerSubtitleElement}</>,
              }
            : undefined,
        leadingItems:
          nativeHeaderLeftItems != null
            ? getIOSHeaderItems(nativeHeaderLeftItems, 'leading')
            : usesHeaderLeftElement
              ? [
                  {
                    id: 'header-left',
                    type: 'item',
                    render: () => <>{headerLeftElement}</>,
                  },
                ]
              : undefined,
        titleItem:
          headerTitleElement != null
            ? {
                id: 'header-title',
                render: () => <>{headerTitleElement}</>,
              }
            : undefined,
        trailingItems:
          nativeHeaderRightItems != null
            ? getIOSHeaderItems(
                [...nativeHeaderRightItems].reverse(),
                'trailing'
              )
            : usesHeaderRightElement
              ? [
                  {
                    id: 'header-right',
                    type: 'item',
                    render: () => <>{headerRightElement}</>,
                  },
                ]
              : undefined,
        largeTitle: headerTitleText,
        largeTitleEnabled: headerLargeTitleEnabled,
        largeSubtitle:
          typeof headerLargeSubtitle === 'string'
            ? headerLargeSubtitle
            : undefined,
        largeSubtitleItem:
          headerLargeSubtitleElement != null
            ? {
                id: 'header-large-subtitle',
                render: () => <>{headerLargeSubtitleElement}</>,
              }
            : undefined,
      },
    };

    const activityMode =
      inactiveBehavior === 'none' || isFocused || isPopped || isDetached
        ? 'normal'
        : inactiveBehavior === 'unmount' &&
            !isBeforeLast &&
            !('state' in route && route.state)
          ? 'unmounted'
          : 'paused';

    /*
     * Native stack options without an equivalent in the current
     * react-native-screens experimental stack API:
     * - headerBackTitle
     * - headerBackTitleStyle
     * - headerLargeStyle
     * - headerLargeTitleShadowVisible
     * - headerLargeTitleStyle
     * - headerStyle
     * - headerShadowVisible
     * - headerBlurEffect
     * - headerLeftBackgroundVisible
     * - headerRightBackgroundVisible
     * - headerTitleAlign
     * - headerTitleStyle
     * - headerSearchBarOptions
     * - headerBackButtonMenuEnabled
     * - headerBackButtonDisplayMode
     * - autoHideHomeIndicator
     * - keyboardHandlingEnabled
     * - navigationBarHidden
     * - statusBarAnimation
     * - statusBarHidden
     * - statusBarStyle
     * - gestureDirection
     * - animationMatchesGesture
     * - fullScreenGestureEnabled
     * - fullScreenGestureShadowEnabled
     * - gestureEnabled (except form sheet dismissal)
     * - gestureResponseDistance
     * - animationTypeForReplace
     * - animation
     * - animationDuration
     * - presentation values other than 'formSheet'
     * - orientation
     * - scrollEdgeEffects
     *
     * Form sheet options that aren't available in the standalone FormSheet:
     * - sheetElevation
     * - sheetShouldOverflowTopInset
     * - sheetResizeAnimationEnabled
     * - unstable_sheetFooter
     */
    return (
      <Stack.Screen
        key={route.key}
        screenKey={route.key}
        activityMode={isPopped || isDetached ? 'detached' : 'attached'}
        preventNativeDismiss={isRemovePrevented}
        onWillAppear={() => {
          if (!shouldEmitScreenTransition()) {
            return;
          }

          navigation.emit({
            type: 'transitionStart',
            data: { closing: false },
            target: route.key,
          });
        }}
        onDidAppear={() => {
          if (!shouldEmitScreenTransition()) {
            return;
          }

          navigation.emit({
            type: 'transitionEnd',
            data: { closing: false },
            target: route.key,
          });
        }}
        onWillDisappear={() => {
          if (!shouldEmitScreenTransition()) {
            return;
          }

          navigation.emit({
            type: 'transitionStart',
            data: { closing: true },
            target: route.key,
          });
        }}
        onDidDisappear={() => {
          if (!shouldEmitScreenTransition()) {
            return;
          }

          navigation.emit({
            type: 'transitionEnd',
            data: { closing: true },
            target: route.key,
          });
        }}
        onDismiss={(screenKey) => {
          dispatchViewState({
            type: 'REMOVE_POPPED_ROUTE',
            key: screenKey,
          });
        }}
        onNativeDismiss={(screenKey) => {
          const routeIndex = state.routes.findIndex((r) => r.key === screenKey);

          if (routeIndex === -1) {
            return;
          }

          const dismissCount = state.index - routeIndex + 1;

          if (dismissCount < 1) {
            return;
          }

          const dismissedRouteKeys = activeRoutes
            .slice(routeIndex)
            .map((route) => route.key);

          dispatchViewState({
            type: 'ADD_NATIVELY_DISMISSED_ROUTES',
            keys: dismissedRouteKeys,
          });

          navigation.dispatch({
            ...StackActions.pop(dismissCount),
            source: screenKey,
            target: state.key,
          });

          setNextDismissedKey(screenKey);
        }}
        onNativeDismissPrevented={() => {
          navigation.dispatch({
            ...StackActions.pop(),
            source: route.key,
            target: state.key,
          });
        }}
      >
        <NavigationProvider
          navigation={descriptor.navigation}
          route={descriptor.route}
        >
          <SceneContent
            descriptor={descriptor}
            headerBack={headerBack}
            activityMode={activityMode}
            backgroundColor={colors.background}
          />
          <NativeStackHeaderConfig
            config={headerConfig}
            toolbarMenuRef={unstable_headerToolbarMenu?.ref}
            toolbarMenuTintColor={headerTintColor ?? colors.text}
          />
        </NavigationProvider>
      </Stack.Screen>
    );
  };

  const renderRouteGroup = (groupIndex: number): React.ReactNode => {
    const group = routeGroups[groupIndex];

    if (group == null) {
      return null;
    }

    const content = (
      <View style={styles.container}>
        {group.routes.length > 0 ? (
          <Stack.Host>
            {group.routes.map((route) =>
              renderScreen(route, route.key === group.sheetRoute?.key)
            )}
          </Stack.Host>
        ) : null}
        {renderRouteGroup(groupIndex + 1)}
      </View>
    );

    if (group.sheetRoute == null) {
      return content;
    }

    const sheetRoute = group.sheetRoute;
    const descriptor = getDescriptor(sheetRoute);
    const routeIndex = state.routes.findIndex(
      (route) => route.key === sheetRoute.key
    );
    const dismissCount = state.index - routeIndex + 1;
    const isOpen = routeIndex !== -1 && dismissCount > 0;
    const activeSheetRoutes =
      routeIndex === -1 ? [] : activeRoutes.slice(routeIndex);
    const preventNativeDismiss = activeSheetRoutes.some(
      (route) => preventedRoutes[route.key]?.preventRemove
    );
    const isGestureEnabled = descriptor.options.gestureEnabled !== false;
    const sheetContentStyle = StyleSheet.flatten(
      descriptor.options.contentStyle
    );

    return (
      <FormSheet
        key={sheetRoute.key}
        isOpen={isOpen}
        detents={descriptor.options.sheetAllowedDetents}
        initialDetentIndex={descriptor.options.sheetInitialDetentIndex}
        largestUndimmedDetentIndex={
          descriptor.options.sheetLargestUndimmedDetentIndex
        }
        preferredCornerRadius={descriptor.options.sheetCornerRadius}
        prefersGrabberVisible={descriptor.options.sheetGrabberVisible}
        prefersScrollingExpandsWhenScrolledToEdge={
          descriptor.options.sheetExpandsWhenScrolledToEdge
        }
        preventNativeDismiss={!isGestureEnabled || preventNativeDismiss}
        nativeContainerStyle={{
          backgroundColor:
            sheetContentStyle?.backgroundColor ?? colors.background,
        }}
        onWillAppear={() => {
          presentedFormSheetKeys.current.delete(sheetRoute.key);

          navigation.emit({
            type: 'transitionStart',
            data: { closing: false },
            target: sheetRoute.key,
          });
        }}
        onDidAppear={() => {
          presentedFormSheetKeys.current.add(sheetRoute.key);

          navigation.emit({
            type: 'transitionEnd',
            data: { closing: false },
            target: sheetRoute.key,
          });
        }}
        onWillDisappear={() => {
          presentedFormSheetKeys.current.delete(sheetRoute.key);

          navigation.emit({
            type: 'transitionStart',
            data: { closing: true },
            target: sheetRoute.key,
          });
        }}
        onDidDisappear={() => {
          presentedFormSheetKeys.current.delete(sheetRoute.key);

          navigation.emit({
            type: 'transitionEnd',
            data: { closing: true },
            target: sheetRoute.key,
          });
        }}
        onDetentChanged={(event) => {
          navigation.emit({
            type: 'sheetDetentChange',
            data: { index: event.nativeEvent.index, stable: true },
            target: sheetRoute.key,
          });
        }}
        onDismiss={() => {
          const dismissedRoutes = routeGroups
            .slice(groupIndex)
            .flatMap((group) => group.routes);

          for (const route of dismissedRoutes) {
            if (viewState.popped.some((p) => p.route.key === route.key)) {
              dispatchViewState({
                type: 'REMOVE_POPPED_ROUTE',
                key: route.key,
              });
            }
          }
        }}
        onNativeDismiss={() => {
          if (routeIndex === -1 || dismissCount < 1) {
            return;
          }

          dispatchViewState({
            type: 'ADD_NATIVELY_DISMISSED_ROUTES',
            keys: activeSheetRoutes.map((route) => route.key),
          });

          navigation.dispatch({
            ...StackActions.pop(dismissCount),
            source: sheetRoute.key,
            target: state.key,
          });

          setNextDismissedKey(sheetRoute.key);
        }}
        onNativeDismissPrevented={() => {
          if (!isGestureEnabled || routeIndex === -1 || dismissCount < 1) {
            return;
          }

          navigation.dispatch({
            ...StackActions.pop(dismissCount),
            source: sheetRoute.key,
            target: state.key,
          });
        }}
      >
        {content}
      </FormSheet>
    );
  };

  return <SafeAreaProviderCompat>{renderRouteGroup(0)}</SafeAreaProviderCompat>;
}

function NativeStackHeaderConfig({
  config,
  toolbarMenuRef,
  toolbarMenuTintColor,
}: {
  config: StackHeaderConfigProps;
  toolbarMenuRef?: React.Ref<NativeStackHeaderToolbarMenuRef> | undefined;
  toolbarMenuTintColor: ColorValue;
}) {
  const ref = React.useRef<StackHeaderConfigRef>(null);

  React.useImperativeHandle(
    toolbarMenuRef,
    () => ({
      setOptions: (identifier, options) => {
        ref.current?.android?.setToolbarMenuElementOptions(
          identifier,
          getAndroidToolbarMenuElementOptions(options, toolbarMenuTintColor)
        );
      },
    }),
    [toolbarMenuTintColor]
  );

  return Platform.OS === 'android' ? (
    <Stack.HeaderConfig ref={ref} {...config} />
  ) : (
    <Stack.HeaderConfig {...config} />
  );
}

function SceneContent({
  descriptor,
  headerBack,
  activityMode,
  backgroundColor,
}: {
  descriptor: NativeStackDescriptor;
  headerBack: React.ContextType<typeof HeaderBackContext>;
  activityMode: React.ComponentProps<typeof ActivityView>['mode'] | 'unmounted';
  backgroundColor: ColorValue;
}) {
  const { route, navigation, options, render } = descriptor;

  const {
    header,
    headerBackground,
    headerShown,
    headerTransparent,
    contentStyle,
  } = options;
  const usesNativeHeaderBackground =
    Platform.OS === 'android' && header == null && headerShown !== false;

  const insets = useSafeAreaInsets();

  const parentHeaderHeight = React.use(HeaderHeightContext);
  const isParentHeaderShown = React.use(HeaderShownContext);

  const isLandscape = useFrameSize((frame) => frame.width > frame.height);

  const topInset =
    isParentHeaderShown ||
    (Platform.OS === 'ios' && !(Platform.isPad || Platform.isTV) && isLandscape)
      ? 0
      : insets.top;

  const defaultHeaderHeight = useFrameSize((frame) =>
    getDefaultHeaderHeight({
      landscape: frame.width > frame.height,
      modalPresentation: false,
      topInset,
    })
  );

  const [animatedHeaderHeight] = React.useState(
    () => new Animated.Value(defaultHeaderHeight)
  );

  const [headerHeight, setHeaderHeight] = React.useState(defaultHeaderHeight);

  const headerContainerRef = React.useRef<View>(null);

  React.useLayoutEffect(() => {
    headerContainerRef.current?.measure((_x, _y, _width, height) => {
      animatedHeaderHeight.setValue(height);
      setHeaderHeight(height);
    });
  }, [animatedHeaderHeight]);

  return (
    <View style={[styles.container, { backgroundColor }, contentStyle]}>
      {activityMode === 'unmounted' ? null : (
        <ActivityView mode={activityMode} visible style={styles.content}>
          <AnimatedHeaderHeightContext.Provider value={animatedHeaderHeight}>
            <HeaderHeightContext.Provider
              value={
                headerShown !== false ? headerHeight : (parentHeaderHeight ?? 0)
              }
            >
              {headerBackground != null && !usesNativeHeaderBackground ? (
                <View
                  style={[
                    styles.background,
                    headerTransparent ? styles.translucent : null,
                    { height: headerHeight },
                  ]}
                >
                  {headerBackground()}
                </View>
              ) : null}
              {header != null && headerShown !== false ? (
                <View
                  style={[
                    styles.header,
                    headerTransparent
                      ? [styles.absolute, { minHeight: headerHeight }]
                      : null,
                  ]}
                >
                  <View
                    ref={headerContainerRef}
                    onLayout={(e) => {
                      const headerHeight = e.nativeEvent.layout.height;

                      animatedHeaderHeight.setValue(headerHeight);
                      setHeaderHeight(headerHeight);
                    }}
                    style={{ pointerEvents: 'box-none' }}
                  >
                    {header({
                      back: headerBack,
                      options,
                      route,
                      navigation,
                    })}
                  </View>
                </View>
              ) : null}
              <HeaderShownContext.Provider
                value={isParentHeaderShown || headerShown !== false}
              >
                <HeaderBackContext.Provider value={headerBack}>
                  {render()}
                </HeaderBackContext.Provider>
              </HeaderShownContext.Provider>
            </HeaderHeightContext.Provider>
          </AnimatedHeaderHeightContext.Provider>
        </ActivityView>
      )}
    </View>
  );
}

function getIOSHeaderItems(
  items: NativeStackHeaderItem[],
  placement: 'leading' | 'trailing'
): StackHeaderItemIOS[] {
  return items.map((item, index) => {
    const fallbackId = `${placement}-${index}`;

    if (item.type === 'button') {
      return {
        id: item.identifier ?? fallbackId,
        type: 'item',
        title: item.label,
        onPress: item.onPress,
      };
    }

    if (item.type === 'menu') {
      const id = item.identifier ?? fallbackId;

      return {
        id,
        type: 'item',
        title: item.label,
        menu: getIOSHeaderMenu(item.menu, `${id}-menu`),
      };
    }

    if (item.type === 'spacing') {
      return {
        id: fallbackId,
        type: 'spacer',
        sizing: 'fixed',
        width: item.spacing,
      };
    }

    return {
      id: fallbackId,
      type: 'item',
      render: () => item.element,
    };
  });
}

function getIOSHeaderMenu(
  menu: NativeStackHeaderItemMenu['menu'],
  id: string
): StackHeaderMenuIOS {
  const menuId = menu.identifier ?? id;

  return {
    id: menuId,
    type: 'menu',
    title: menu.title,
    singleSelection:
      typeof menu.multiselectable === 'boolean'
        ? !menu.multiselectable
        : undefined,
    ...(menu.onSelectionChange != null
      ? { onSelectionChange: menu.onSelectionChange }
      : {}),
    children: menu.items.map((item, index) =>
      getIOSHeaderMenuElement(item, `${menuId}-${index}`)
    ),
  };
}

function getIOSHeaderMenuElement(
  item: NativeStackHeaderItemMenu['menu']['items'][number],
  id: string
): StackHeaderMenuElementIOS {
  if (item.type === 'action') {
    return {
      id: item.identifier ?? id,
      type: 'menuItem',
      title: item.label,
      itemType: item.role,
      initialToggleState: item.initialState ?? item.state === 'on',
      ...(item.onPress != null ? { onPress: item.onPress } : {}),
      keepsMenuPresented: item.keepsMenuPresented,
    };
  }

  const menuId = item.identifier ?? id;

  return {
    id: menuId,
    type: 'menu',
    title: item.label,
    singleSelection:
      typeof item.multiselectable === 'boolean'
        ? !item.multiselectable
        : undefined,
    ...(item.onSelectionChange != null
      ? { onSelectionChange: item.onSelectionChange }
      : {}),
    children: item.items.map((child, index) =>
      getIOSHeaderMenuElement(child, `${menuId}-${index}`)
    ),
  };
}

function getAndroidBackButtonIcon(
  icon: NativeStackHeaderBackIcon,
  tintColor: ColorValue
): StackHeaderConfigAndroid['backButtonIcon'] {
  if (icon.type === 'drawableResource') {
    return {
      type: 'drawableResource',
      name: icon.name,
    };
  }

  if (icon.type === 'image') {
    return {
      type: 'imageSource',
      imageSource: icon.source,
    };
  }

  if (icon.type === 'materialSymbol' && Platform.OS === 'android') {
    return {
      type: 'imageSource',
      imageSource: MaterialSymbol.getImageSource({
        name: icon.name,
        variant: icon.variant,
        weight: icon.weight,
        color: tintColor,
      }),
    };
  }

  throw new Error(
    `Unsupported back button icon type: ${icon.type}. Only 'image', 'materialSymbol' and 'drawableResource' icons are supported on Android.`
  );
}

function getAndroidToolbarMenu(
  menu: NativeStackHeaderToolbarMenu,
  tintColor: ColorValue
): StackHeaderToolbarMenuAndroid {
  return {
    groups: menu.groups?.map((group) => ({
      groupId: group.identifier,
      singleSelection: group.singleSelection,
      ...(group.onSelectionChange != null
        ? { onSelectionChange: group.onSelectionChange }
        : {}),
    })),
    ...(menu.items != null
      ? {
          children: menu.items.map((item) =>
            getAndroidToolbarMenuElement(item, tintColor)
          ),
        }
      : {}),
  };
}

function getAndroidToolbarMenuElement(
  item: NativeStackHeaderToolbarMenuElement,
  tintColor: ColorValue
): StackHeaderToolbarMenuElementAndroid {
  const base = {
    id: item.identifier,
    title: item.label,
    titleCondensed: item.condensedLabel,
    tooltipText: item.tooltip,
    hidden: item.hidden,
    disabled: item.disabled,
    showAsAction: item.showAsAction,
    icon:
      item.icon != null
        ? getAndroidBackButtonIcon(item.icon, tintColor)
        : undefined,
    iconTintColorNormal:
      item.iconTintColor ??
      (item.iconTintColorPressed != null ||
      item.iconTintColorFocused != null ||
      item.iconTintColorDisabled != null
        ? tintColor
        : undefined),
    iconTintColorPressed: item.iconTintColorPressed,
    iconTintColorFocused: item.iconTintColorFocused,
    iconTintColorDisabled: item.iconTintColorDisabled,
  };

  if (item.type === 'item') {
    return {
      ...base,
      type: 'menuItem',
      groupId: item.groupIdentifier,
      itemType: item.role,
      initialToggleState: item.initialState,
      onPress: item.onPress,
    };
  }

  return {
    ...base,
    type: 'menu',
    menuTitle: item.menuLabel,
    groups: item.groups?.map((group) => ({
      groupId: group.identifier,
      singleSelection: group.singleSelection,
      ...(group.onSelectionChange != null
        ? { onSelectionChange: group.onSelectionChange }
        : {}),
    })),
    ...(item.items != null
      ? {
          children: item.items.map((child) =>
            getAndroidToolbarMenuElement(child, tintColor)
          ),
        }
      : {}),
  };
}

function getAndroidToolbarMenuElementOptions(
  options: NativeStackHeaderToolbarMenuElementOptions,
  tintColor: ColorValue
): StackHeaderToolbarMenuElementOptionsAndroid {
  return {
    ...('label' in options ? { title: options.label } : {}),
    ...('condensedLabel' in options
      ? { titleCondensed: options.condensedLabel }
      : {}),
    ...('tooltip' in options ? { tooltipText: options.tooltip } : {}),
    ...('hidden' in options ? { hidden: options.hidden } : {}),
    ...('disabled' in options ? { disabled: options.disabled } : {}),
    ...('showAsAction' in options
      ? { showAsAction: options.showAsAction }
      : {}),
    ...('icon' in options
      ? {
          icon:
            options.icon != null
              ? getAndroidBackButtonIcon(options.icon, tintColor)
              : undefined,
        }
      : {}),
    ...('iconTintColor' in options
      ? { iconTintColorNormal: options.iconTintColor }
      : {}),
    ...('iconTintColorPressed' in options
      ? { iconTintColorPressed: options.iconTintColorPressed }
      : {}),
    ...('iconTintColorFocused' in options
      ? { iconTintColorFocused: options.iconTintColorFocused }
      : {}),
    ...('iconTintColorDisabled' in options
      ? { iconTintColorDisabled: options.iconTintColorDisabled }
      : {}),
    ...('checked' in options ? { checked: options.checked } : {}),
    ...('menuLabel' in options ? { menuTitle: options.menuLabel } : {}),
  };
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  header: {
    zIndex: 1,
  },
  absolute: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
  },
  translucent: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    zIndex: 1,
    elevation: 1,
  },
  background: {
    overflow: 'hidden',
  },
});
