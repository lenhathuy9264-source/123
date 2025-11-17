export interface SceneFrame {
  id: number;
  timestamp: number;
  imageUrl: string;
  generated3dImageUrl?: string | null; // The URL of the generated 3D image
  isGenerating3d?: boolean; // Loading state for this specific frame
  generation3dError?: string | null; // Error state for this specific frame
}
