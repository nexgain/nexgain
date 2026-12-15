// Taking a photo for proof of delivery, a failed attempt, a van check, a fuel
// receipt or an incident (the camera; on web or without a camera, the library).
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

export type Photo = { uri: string; mimeType: string | null };

export async function takePhoto(): Promise<{ photo: Photo | null; error: string | null }> {
  try {
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm.granted) {
        const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5 });
        if (res.canceled) return { photo: null, error: null };
        return { photo: { uri: res.assets[0].uri, mimeType: res.assets[0].mimeType ?? 'image/jpeg' }, error: null };
      }
    }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.5 });
    if (res.canceled) return { photo: null, error: null };
    return { photo: { uri: res.assets[0].uri, mimeType: res.assets[0].mimeType ?? 'image/jpeg' }, error: null };
  } catch {
    return { photo: null, error: 'Couldn’t open the camera. Check NexGain is allowed to use it in your phone’s settings.' };
  }
}
