export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TranslationBlock {
  original: string;
  translated: string;
  bbox: BBox;
  confidence: number;
}

export interface TranslationCache {
  imageUrl: string;
  blocks: TranslationBlock[];
  timestamp: number;
}

export interface Settings {
  visionApiKey: string;
  translationProvider: 'deepl' | 'google';
  deeplApiKey: string;
  googleApiKey: string;
  overlayEnabled: boolean;
  minImageSize: number;
  prefetchCount: number;
}

export type MessageType =
  | 'TRANSLATE_IMAGE'
  | 'TRANSLATION_RESULT'
  | 'TRANSLATION_ERROR'
  | 'PREFETCH_IMAGES'
  | 'TOGGLE_OVERLAY'
  | 'GET_SETTINGS'
  | 'SAVE_SETTINGS'
  | 'GET_STATUS';

export interface Message {
  type: MessageType;
  payload?: unknown;
}

export interface TranslateImageMessage extends Message {
  type: 'TRANSLATE_IMAGE';
  payload: {
    imageUrl: string;
    imageIndex: number;
  };
}

export interface TranslationResultMessage extends Message {
  type: 'TRANSLATION_RESULT';
  payload: {
    imageUrl: string;
    blocks: TranslationBlock[];
  };
}

export interface TranslationErrorMessage extends Message {
  type: 'TRANSLATION_ERROR';
  payload: {
    imageUrl: string;
    error: string;
  };
}

export interface PrefetchImagesMessage extends Message {
  type: 'PREFETCH_IMAGES';
  payload: {
    imageUrls: string[];
  };
}
