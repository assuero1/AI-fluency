import { useEffect, useState } from 'react';
import type { ImageSourcePropType, StyleProp, ViewStyle } from 'react-native';
import { Animated, Easing, Image, View } from 'react-native';

export type TalkitoPngIconName =
  | 'streak-flame' | 'trophy' | 'target' | 'lightbulb' | 'brain' | 'lightning'
  | 'party-popper' | 'teacher-chameleon' | 'microphone' | 'listening-bubble'
  | 'calendar-desk' | 'clock-timer' | 'travel-suitcase' | 'remote-laptop'
  | 'growth-stairs' | 'badge-essential' | 'badge-native' | 'badge-power'
  | 'check-stamp' | 'alert-badge' | 'lock-gold' | 'chameleon-standing'
  | 'book-open' | 'speech-bubble' | 'bot-chameleon' | 'user-round' | 'users'
  | 'sparkles';

export type TalkitoActionIconName =
  | 'chevron-left' | 'chevron-right' | 'chevron-down' | 'arrow-right' | 'play'
  | 'pause' | 'volume' | 'skip-back' | 'skip-forward' | 'rotate-ccw' | 'send'
  | 'close-x' | 'search' | 'copy' | 'trash' | 'bell' | 'key' | 'server'
  | 'log-out' | 'languages' | 'wifi-off' | 'plus' | 'info' | 'shield-alert'
  | 'download' | 'mic-off' | 'shuffle' | 'refresh' | 'loader' | 'edit' | 'layers'
  | 'home' | 'check';

export type TalkitoIconName = TalkitoPngIconName | TalkitoActionIconName;

const pngSources: Record<TalkitoPngIconName, ImageSourcePropType> = {
  'streak-flame': require('../../assets/icons/talkito/botanical-v7-reference-green/streak-flame.png'),
  trophy: require('../../assets/icons/talkito/botanical-v7-reference-green/trophy.png'),
  target: require('../../assets/icons/talkito/botanical-v7-reference-green/target.png'),
  lightbulb: require('../../assets/icons/talkito/botanical-v7-reference-green/lightbulb.png'),
  brain: require('../../assets/icons/talkito/botanical-v7-reference-green/brain.png'),
  lightning: require('../../assets/icons/talkito/botanical-v7-reference-green/lightning.png'),
  'party-popper': require('../../assets/icons/talkito/botanical-v7-reference-green/party-popper.png'),
  'teacher-chameleon': require('../../assets/icons/talkito/botanical-v7-reference-green/teacher-chameleon.png'),
  microphone: require('../../assets/icons/talkito/botanical-v7-reference-green/microphone.png'),
  'listening-bubble': require('../../assets/icons/talkito/botanical-v7-reference-green/listening-bubble.png'),
  'calendar-desk': require('../../assets/icons/talkito/botanical-v7-reference-green/calendar-desk.png'),
  'clock-timer': require('../../assets/icons/talkito/botanical-v7-reference-green/clock-timer.png'),
  'travel-suitcase': require('../../assets/icons/talkito/botanical-v7-reference-green/travel-suitcase.png'),
  'remote-laptop': require('../../assets/icons/talkito/botanical-v7-reference-green/remote-laptop.png'),
  'growth-stairs': require('../../assets/icons/talkito/botanical-v7-reference-green/growth-stairs.png'),
  'badge-essential': require('../../assets/icons/talkito/botanical-v7-reference-green/badge-essential.png'),
  'badge-native': require('../../assets/icons/talkito/botanical-v7-reference-green/badge-native.png'),
  'badge-power': require('../../assets/icons/talkito/botanical-v7-reference-green/badge-power.png'),
  'check-stamp': require('../../assets/icons/talkito/botanical-v7-reference-green/check-stamp.png'),
  'alert-badge': require('../../assets/icons/talkito/botanical-v7-reference-green/alert-badge.png'),
  'lock-gold': require('../../assets/icons/talkito/botanical-v7-reference-green/lock-gold.png'),
  'chameleon-standing': require('../../assets/icons/talkito/botanical-v7-reference-green/chameleon-standing.png'),
  'book-open': require('../../assets/icons/talkito/botanical-v7-reference-green/book-open.png'),
  'speech-bubble': require('../../assets/icons/talkito/botanical-v7-reference-green/speech-bubble.png'),
  'bot-chameleon': require('../../assets/icons/talkito/botanical-v7-reference-green/bot-chameleon.png'),
  'user-round': require('../../assets/icons/talkito/botanical-v7-reference-green/user-round.png'),
  users: require('../../assets/icons/talkito/botanical-v7-reference-green/users.png'),
  sparkles: require('../../assets/icons/talkito/botanical-v7-reference-green/sparkles.png'),
};

const actionSources: Record<TalkitoActionIconName, ImageSourcePropType> = {
  'chevron-left': require('../../assets/icons/talkito/botanical-v7-reference-green/chevron-left.png'),
  'chevron-right': require('../../assets/icons/talkito/botanical-v7-reference-green/chevron-right.png'),
  'chevron-down': require('../../assets/icons/talkito/botanical-v7-reference-green/chevron-down.png'),
  'arrow-right': require('../../assets/icons/talkito/botanical-v7-reference-green/arrow-right.png'),
  play: require('../../assets/icons/talkito/botanical-v7-reference-green/play.png'),
  pause: require('../../assets/icons/talkito/botanical-v7-reference-green/pause.png'),
  volume: require('../../assets/icons/talkito/botanical-v7-reference-green/volume.png'),
  'skip-back': require('../../assets/icons/talkito/botanical-v7-reference-green/skip-back.png'),
  'skip-forward': require('../../assets/icons/talkito/botanical-v7-reference-green/skip-forward.png'),
  'rotate-ccw': require('../../assets/icons/talkito/botanical-v7-reference-green/rotate-ccw.png'),
  send: require('../../assets/icons/talkito/botanical-v7-reference-green/send.png'),
  'close-x': require('../../assets/icons/talkito/botanical-v7-reference-green/close-x.png'),
  search: require('../../assets/icons/talkito/botanical-v7-reference-green/search.png'),
  copy: require('../../assets/icons/talkito/botanical-v7-reference-green/copy.png'),
  trash: require('../../assets/icons/talkito/botanical-v7-reference-green/trash.png'),
  bell: require('../../assets/icons/talkito/botanical-v7-reference-green/bell.png'),
  key: require('../../assets/icons/talkito/botanical-v7-reference-green/key.png'),
  server: require('../../assets/icons/talkito/botanical-v7-reference-green/server.png'),
  'log-out': require('../../assets/icons/talkito/botanical-v7-reference-green/log-out.png'),
  languages: require('../../assets/icons/talkito/botanical-v7-reference-green/languages.png'),
  'wifi-off': require('../../assets/icons/talkito/botanical-v7-reference-green/wifi-off.png'),
  plus: require('../../assets/icons/talkito/botanical-v7-reference-green/plus.png'),
  info: require('../../assets/icons/talkito/botanical-v7-reference-green/info.png'),
  'shield-alert': require('../../assets/icons/talkito/botanical-v7-reference-green/shield-alert.png'),
  download: require('../../assets/icons/talkito/botanical-v7-reference-green/download.png'),
  'mic-off': require('../../assets/icons/talkito/botanical-v7-reference-green/mic-off.png'),
  shuffle: require('../../assets/icons/talkito/botanical-v7-reference-green/shuffle.png'),
  refresh: require('../../assets/icons/talkito/botanical-v7-reference-green/refresh.png'),
  loader: require('../../assets/icons/talkito/botanical-v7-reference-green/loader.png'),
  edit: require('../../assets/icons/talkito/botanical-v7-reference-green/edit.png'),
  layers: require('../../assets/icons/talkito/botanical-v7-reference-green/layers.png'),
  home: require('../../assets/icons/talkito/botanical-v7-reference-green/home.png'),
  check: require('../../assets/icons/talkito/botanical-v7-reference-green/check.png'),
};

export function isPngIcon(name: TalkitoIconName): name is TalkitoPngIconName {
  return name in pngSources;
}

export type TalkitoIconProps = {
  name: TalkitoIconName;
  size?: number;
  color?: string;
  alt?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function TalkitoIcon({
  name,
  size = 24,
  color = '#1F1F1F',
  alt = '',
  style,
  testID,
}: TalkitoIconProps) {
  const [rotation] = useState(() => new Animated.Value(0));
  const accessibility = alt
    ? { accessible: true, accessibilityLabel: alt, accessibilityRole: 'image' as const, importantForAccessibility: 'yes' as const }
    : { accessible: false, importantForAccessibility: 'no-hide-descendants' as const };

  useEffect(() => {
    rotation.stopAnimation();
    rotation.setValue(0);
    if (name !== 'loader') return;

    const animation = Animated.loop(Animated.timing(rotation, {
      duration: 850,
      easing: Easing.linear,
      toValue: 1,
      useNativeDriver: true,
    }));
    animation.start();
    return () => animation.stop();
  }, [name, rotation]);

  const loaderRotation = rotation.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const icon = <Image
    accessible={false}
    resizeMode="contain"
    source={isPngIcon(name) ? pngSources[name] : actionSources[name]}
    style={{ width: size, height: size, ...(name === 'check' && color === '#FFFFFF' ? { tintColor: color } : {}) }}
  />;
  const containerStyle = [{ width: size, height: size, flexShrink: 0 as const }, style];

  if (name === 'loader') return (
    <Animated.View {...accessibility} style={[containerStyle, { transform: [{ rotate: loaderRotation }] }]} testID={testID}>
      {icon}
    </Animated.View>
  );

  return <View {...accessibility} style={containerStyle} testID={testID}>{icon}</View>;
}
