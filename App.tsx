
import React, { useState, useRef } from 'react';
import type { SceneFrame } from './types';
import { generate3dStyleImage } from './services/geminiService';
import { detectSceneChanges } from './services/videoService';
import { UploadIcon, SparklesIcon, FilmIcon, CameraIcon, CubeIcon, ScissorsIcon, DownloadIcon, SaveIcon, FolderOpenIcon, PlayIcon, StopIcon } from './components/icons';

const App: React.FC = () => {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [sceneFrames, setSceneFrames] = useState<SceneFrame[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadProjectInputRef = useRef<HTMLInputElement>(null);
  const generationStopController = useRef<boolean>(false);


  // State for the 3D generation feature
  const [capturedFrame, setCapturedFrame] = useState<string | null>(null);
  const [generatedImage, setGeneratedImage] = useState<string | null>(null);
  const [isGenerating3d, setIsGenerating3d] = useState<boolean>(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [isGeneratingAll, setIsGeneratingAll] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [projectAwaitingVideo, setProjectAwaitingVideo] = useState<string | null>(null);


  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // If we are waiting for a specific video for a loaded project
    if (projectAwaitingVideo) {
      if (file.name === projectAwaitingVideo) {
        // Correct video uploaded, load it and resume generation
        setVideoFile(file);
        const url = URL.createObjectURL(file);
        setVideoUrl(url);
        setError(null); // Clear the "please upload" message
        setProjectAwaitingVideo(null); // Reset the waiting state

        // Automatically resume generation for incomplete frames
        // Use a timeout to ensure the video element has had a chance to render before any potential operations
        setTimeout(() => handleGenerateAll3d(), 100);
      } else {
        // Incorrect video uploaded
        setError(`Wrong video file. Please upload "${projectAwaitingVideo}".`);
      }
      return; // Stop further execution for this branch
    }

    // Default behavior for a new session
    setVideoFile(file);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setSceneFrames([]);
    setError(null);
    setCapturedFrame(null);
    setGeneratedImage(null);
    setGenerationError(null);
    setAnalysisProgress(0);
    setIsPaused(false);
    setProjectAwaitingVideo(null);
  };

  const handleDetectScenes = async () => {
    if (!videoFile) {
      setError("Please upload a video file first.");
      return;
    }

    setIsLoading(true);
    setSceneFrames([]);
    setError(null);
    setAnalysisProgress(0);
    setIsPaused(false);

    try {
      const frames = await detectSceneChanges(videoFile, (progress) => {
        setAnalysisProgress(progress);
      });
      setSceneFrames(frames);
      if (frames.length <= 1) { // The first frame is always included
          setError("No significant scene changes were detected in this video.");
      }
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : "An unknown error occurred during scene analysis.");
    } finally {
      setIsLoading(false);
      setAnalysisProgress(0);
    }
  };

  const handleCaptureFrame = () => {
    if (!videoRef.current) return;
    
    const canvas = document.createElement('canvas');
    const video = videoRef.current;
    const context = canvas.getContext('2d');

    if (context) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        setCapturedFrame(dataUrl);
        setGeneratedImage(null); // Clear previous generation
        setGenerationError(null);
    }
  };

  const handleGenerate3dImage = async () => {
    if (!capturedFrame) {
        setGenerationError("Please capture a frame first.");
        return;
    }

    setIsGenerating3d(true);
    setGeneratedImage(null);
    setGenerationError(null);

    try {
        const base64Data = capturedFrame.split(',')[1];
        const resultBase64 = await generate3dStyleImage(base64Data);
        setGeneratedImage(`data:image/png;base64,${resultBase64}`);
    } catch (err) {
        setGenerationError(err instanceof Error ? err.message : "An unknown error occurred during 3D image generation.");
    } finally {
        setIsGenerating3d(false);
    }
  };

  const handleGenerate3dForSceneFrame = async (frameId: number) => {
    const frameIndex = sceneFrames.findIndex(f => f.id === frameId);
    if (frameIndex === -1) return;

    const frame = sceneFrames[frameIndex];
    if (!frame.imageUrl) return;

    // Set loading state for the specific frame
    setSceneFrames(prevFrames =>
      prevFrames.map(f => f.id === frameId ? { ...f, isGenerating3d: true, generation3dError: null, generated3dImageUrl: null } : f)
    );

    try {
      const base64Data = frame.imageUrl.split(',')[1];
      const resultBase64 = await generate3dStyleImage(base64Data);
      const newImageUrl = `data:image/png;base64,${resultBase64}`;

      // Update the specific frame with the result
      setSceneFrames(prevFrames =>
        prevFrames.map(f => f.id === frameId ? { ...f, isGenerating3d: false, generated3dImageUrl: newImageUrl } : f)
      );

    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "An unknown error occurred.";
      // Update the specific frame with the error
      setSceneFrames(prevFrames =>
        prevFrames.map(f => f.id === frameId ? { ...f, isGenerating3d: false, generation3dError: errorMessage } : f)
      );
      // Re-throw to signal failure to the batch processor
      throw err;
    }
  };

  const handleGenerateAll3d = async () => {
    setIsGeneratingAll(true);
    setError(null);
    setIsPaused(false);
    generationStopController.current = false; // Reset stop signal on new run

    const framesToProcess = [...sceneFrames];

    for (const frame of framesToProcess) {
        // Check for stop signal from user
        if (generationStopController.current) {
            console.log("Generation stopped by user.");
            break; // Exit the loop
        }
        
        // Check the latest state from within the loop to see if we should skip
        let shouldContinue = true;
        setSceneFrames(currentFrames => {
            const currentFrame = currentFrames.find(f => f.id === frame.id);
            // Skip if frame is missing or already has an image
            if (!currentFrame || currentFrame.generated3dImageUrl) {
                shouldContinue = false;
            }
            return currentFrames;
        });

        if (!shouldContinue) continue;
        
        try {
            await handleGenerate3dForSceneFrame(frame.id);
        } catch (e) {
            const errorMessage = e instanceof Error ? e.message : "An unknown error occurred.";
            console.error(`Failed to generate 3D for frame ${frame.id}:`, errorMessage);
            
            if (errorMessage.includes("quota exceeded")) {
                setError("API quota limit reached. Generation paused. You can save your project and resume later by re-uploading the video.");
                setIsPaused(true);
                // Break the loop, setIsGeneratingAll(false) will be called after
                break;
            }
            // For other errors, the error is set on the specific frame, and we just continue the loop.
        }
    }
    setIsGeneratingAll(false);
  };

  const handleStopGeneration = () => {
    generationStopController.current = true;
  };
  
  const handleDownloadImage = (imageUrl: string, timestamp: number) => {
    const link = document.createElement('a');
    link.href = imageUrl;
    link.download = `scene_3d_${timestamp.toFixed(2)}s.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  
  const handleDownloadAll = () => {
      const generatedFrames = sceneFrames.filter(frame => frame.generated3dImageUrl);
      generatedFrames.forEach((frame, index) => {
          setTimeout(() => {
              handleDownloadImage(frame.generated3dImageUrl!, frame.timestamp);
          }, index * 300); // Stagger downloads slightly
      });
  };

  const handleSaveProject = () => {
    if (!videoFile && !projectAwaitingVideo) {
        setError("Cannot save without an associated video file.");
        return;
    }
    if(sceneFrames.length === 0) {
        setError("Nothing to save. Please detect scenes first.");
        return;
    }


    const projectData = {
      version: 1,
      videoFileName: videoFile?.name || projectAwaitingVideo,
      sceneFrames: sceneFrames,
    };

    const jsonString = JSON.stringify(projectData, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    const projectFileName = (videoFile?.name || projectAwaitingVideo)?.split('.').slice(0, -1).join('.') + '_project.json';
    link.download = projectFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleLoadProject = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const text = e.target?.result as string;
            const projectData = JSON.parse(text);

            if (projectData && projectData.version === 1 && Array.isArray(projectData.sceneFrames)) {
                // Reset main state
                setVideoFile(null);
                setVideoUrl(null);
                setCapturedFrame(null);
                setGeneratedImage(null);
                
                // Load project data
                setSceneFrames(projectData.sceneFrames);
                setProjectAwaitingVideo(projectData.videoFileName);
                setIsPaused(projectData.sceneFrames.some((f: SceneFrame) => !f.generated3dImageUrl && !!f.generation3dError));
                
                // Prompt user to re-upload video
                setError(`Project "${projectData.videoFileName}" loaded. Please re-upload the original video file to automatically resume generation.`);
            } else {
                setError("Invalid project file format.");
            }
        } catch (err) {
            console.error(err);
            setError("Failed to read or parse project file.");
        } finally {
            // Reset file input value to allow loading the same file again
            if (event.target) {
                event.target.value = '';
            }
        }
    };
    reader.onerror = () => {
        setError("Error reading the project file.");
    };
    reader.readAsText(file);
  };


  const isDetectButtonDisabled = isLoading || !videoFile;
  const hasGeneratedImages = sceneFrames.some(f => f.generated3dImageUrl);


  return (
    <div className="min-h-screen bg-gray-900 text-white flex flex-col items-center p-4 sm:p-6 lg:p-8">
      <div className="w-full max-w-5xl">
        <header className="text-center mb-8">
            <div className="flex justify-center items-center gap-4 mb-2">
                <SparklesIcon className="w-10 h-10 text-purple-400"/>
                <h1 className="text-4xl sm:text-5xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-400 to-indigo-500">
                    TM - MEDIA DỰNG ẢNH 3D
                </h1>
            </div>
            <p className="text-lg text-gray-400">Automatically detect scene changes and generate 3D renders from any frame.</p>
            <div className="mt-6 flex justify-center gap-4">
              <button
                  onClick={() => loadProjectInputRef.current?.click()}
                  disabled={isLoading || isGeneratingAll}
                  className="flex items-center gap-2 py-2 px-4 bg-gray-700 hover:bg-gray-600 rounded-md transition-colors text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                  <FolderOpenIcon className="w-5 h-5" />
                  <span>Load Project</span>
              </button>
              <input type="file" ref={loadProjectInputRef} onChange={handleLoadProject} accept=".json" className="hidden" />

              <button
                  onClick={handleSaveProject}
                  disabled={isLoading || isGeneratingAll || sceneFrames.length === 0}
                  className="flex items-center gap-2 py-2 px-4 bg-gray-700 hover:bg-gray-600 rounded-md transition-colors text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                  <SaveIcon className="w-5 h-5" />
                  <span>Save Project</span>
              </button>
            </div>
        </header>

        <main className="space-y-8">
          <div className="bg-gray-800 border border-gray-700 rounded-lg p-6 shadow-lg">
            {!videoUrl && !projectAwaitingVideo ? (
                <div 
                    className="flex flex-col items-center justify-center border-2 border-dashed border-gray-600 rounded-lg p-12 text-center cursor-pointer hover:border-purple-400 hover:bg-gray-700/50 transition-colors"
                    onClick={() => fileInputRef.current?.click()}
                >
                    <UploadIcon className="w-12 h-12 text-gray-500 mb-4" />
                    <p className="text-xl font-semibold">Click to upload a video</p>
                    <p className="text-gray-400">MP4, WebM, Ogg</p>
                    <input type="file" ref={fileInputRef} onChange={handleFileChange} accept="video/mp4,video/webm,video/ogg" className="hidden" />
                </div>
            ) : (
              <div className="space-y-4">
                {videoUrl ? (
                  <video ref={videoRef} src={videoUrl} controls className="w-full rounded-lg" />
                ) : projectAwaitingVideo ? (
                  <div className="flex flex-col items-center justify-center border-2 border-dashed border-purple-400 rounded-lg p-12 text-center bg-gray-700/50">
                     <UploadIcon className="w-12 h-12 text-gray-400 mb-4" />
                     <p className="text-xl font-semibold">Awaiting Video</p>
                     <p className="text-gray-300">Please upload: <span className="font-mono font-bold text-purple-300">{projectAwaitingVideo}</span></p>
                  </div>
                ) : null}
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full text-center py-2 px-4 bg-gray-700 hover:bg-gray-600 rounded-md transition-colors text-sm"
                >
                  {projectAwaitingVideo ? `Upload "${projectAwaitingVideo}"` : 'Change Video'}
                </button>
                 <input type="file" ref={fileInputRef} onChange={handleFileChange} accept="video/mp4,video/webm,video/ogg" className="hidden" />
              </div>
            )}
          </div>

          {videoUrl && (
             <div className="bg-gray-800 border border-gray-700 rounded-lg p-6 shadow-lg space-y-4">
                <div className="flex items-center gap-3 mb-2">
                    <CameraIcon className="w-6 h-6 text-purple-400" />
                    <h2 className="text-2xl font-semibold">Manual Frame Capture &amp; 3D Generation</h2>
                </div>
                 <p className="text-gray-400 text-sm">Use the video player controls to find a specific moment, then capture it manually.</p>

                <button
                    onClick={handleCaptureFrame}
                    className="w-full flex items-center justify-center gap-2 py-2 px-4 bg-gray-700 hover:bg-gray-600 rounded-md transition-colors"
                >
                    <CameraIcon className="w-5 h-5" />
                    Capture Current Frame
                </button>

                {capturedFrame && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                        <div className="space-y-3 text-center">
                            <h3 className="font-semibold text-gray-300">Captured Frame</h3>
                            <img src={capturedFrame} alt="Captured frame" className="rounded-lg w-full" />
                            <button
                                onClick={handleGenerate3dImage}
                                disabled={isGenerating3d}
                                className="w-full flex items-center justify-center gap-3 py-3 px-6 bg-gradient-to-r from-teal-500 to-cyan-600 hover:from-teal-600 hover:to-cyan-700 text-white font-bold rounded-lg shadow-lg transform hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:scale-100"
                            >
                                {isGenerating3d ? (
                                    <><svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>Generating...</>
                                ) : (
                                    <><CubeIcon className="w-6 h-6" />Generate 3D Style Image</>
                                )}
                            </button>
                        </div>

                        <div className="space-y-3 text-center">
                            <h3 className="font-semibold text-gray-300">Generated 3D Image</h3>
                            <div className="bg-gray-700/50 rounded-lg aspect-video flex items-center justify-center p-4 min-h-[200px]">
                                {isGenerating3d && ( <div className="text-center text-gray-400"><svg className="animate-spin mx-auto h-8 w-8 text-white mb-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>Generating...</div>)}
                                {generationError && !isGenerating3d && ( <div className="text-red-400">{generationError}</div>)}
                                {generatedImage && !isGenerating3d && ( <img src={generatedImage} alt="Generated 3D style" className="rounded-lg w-full" />)}
                                {!generatedImage && !isGenerating3d && !generationError && (<p className="text-gray-500">Output will appear here</p>)}
                            </div>
                        </div>
                    </div>
                )}
            </div>
          )}

          {videoUrl && (
            <div className="bg-gray-800 border border-gray-700 rounded-lg p-6 shadow-lg space-y-4">
              <div className="flex items-center gap-3">
                <ScissorsIcon className="w-6 h-6 text-purple-400" />
                <h2 className="text-2xl font-semibold">Automatic Scene Detection</h2>
              </div>
              <p className="text-gray-400">Click the button below to analyze the video and extract the first frame from each detected scene.</p>
              <button
                onClick={handleDetectScenes}
                disabled={isDetectButtonDisabled}
                className="w-full max-w-md mx-auto flex items-center justify-center gap-3 py-3 px-6 bg-gradient-to-r from-purple-500 to-indigo-600 hover:from-purple-600 hover:to-indigo-700 text-white font-bold rounded-lg shadow-lg transform hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:scale-100"
              >
                {isLoading ? (
                  <><svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>Analyzing...</>
                ) : (
                  <><ScissorsIcon className="w-6 h-6" />Detect Scene Changes</>
                )}
              </button>
              {isLoading && (
                  <div className="w-full bg-gray-700 rounded-full h-2.5 mt-4">
                      <div 
                          className="bg-purple-500 h-2.5 rounded-full transition-all duration-200" 
                          style={{ width: `${Math.round(analysisProgress * 100)}%` }}>
                      </div>
                  </div>
              )}
            </div>
          )}
          
          {error && <div className="text-center bg-red-900/50 border border-red-500 text-red-300 p-4 rounded-lg">{error}</div>}

          {sceneFrames.length > 0 && (
            <div className="bg-gray-800 border border-gray-700 rounded-lg p-6 shadow-lg">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3">
                        <FilmIcon className="w-6 h-6 text-purple-400" />
                        <h2 className="text-2xl font-semibold">Detected Scene Frames</h2>
                    </div>
                    <div className="flex items-center gap-2">
                        {isGeneratingAll ? (
                            <button
                                onClick={handleStopGeneration}
                                className="flex items-center justify-center gap-2 py-2 px-3 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-md text-sm transition-all"
                            >
                                <StopIcon className="w-4 h-4" />
                                <span>Stop Generation</span>
                            </button>
                        ) : (
                            <button
                                onClick={handleGenerateAll3d}
                                disabled={!videoFile}
                                className="flex items-center justify-center gap-2 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white font-semibold rounded-md text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {isPaused ? <PlayIcon className="w-4 h-4" /> : <CubeIcon className="w-4 h-4" />}
                                <span>{isPaused ? 'Resume Generation' : 'Generate 3D for All'}</span>
                            </button>
                        )}
                        {hasGeneratedImages && (
                            <button
                                onClick={handleDownloadAll}
                                className="flex items-center justify-center gap-2 py-2 px-4 bg-gray-600 hover:bg-gray-500 text-white rounded-md text-sm font-semibold transition-colors"
                                aria-label="Download all generated 3D images"
                                >
                                <DownloadIcon className="w-4 h-4" />
                                <span>Download All</span>
                            </button>
                        )}
                    </div>
                </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {sceneFrames.map(frame => (
                  <div key={frame.id} className="bg-gray-700/50 p-3 rounded-lg flex flex-col gap-3 transition-all shadow-md hover:shadow-purple-500/20">
                    <div className="relative group overflow-hidden rounded-md">
                      <img src={frame.imageUrl} alt={`Scene at ${frame.timestamp.toFixed(2)}s`} className="w-full aspect-video object-cover" />
                      <div className="absolute bottom-0 left-0 right-0 bg-black/70 text-white text-xs text-center py-1">
                        <span className="font-mono">Timestamp: {frame.timestamp.toFixed(2)}s</span>
                      </div>
                    </div>
                    
                    <div className="flex flex-col gap-2">
                      <div className="aspect-video bg-gray-800 rounded-md flex items-center justify-center text-center text-gray-400 p-2 overflow-hidden">
                          {frame.isGenerating3d ? (
                            <div className="text-center text-gray-400">
                                <svg className="animate-spin mx-auto h-6 w-6 text-white mb-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                <span className="text-sm">Generating...</span>
                            </div>
                          ) : frame.generation3dError ? (
                              <div className="text-red-400 text-xs px-2">{frame.generation3dError}</div>
                          ) : frame.generated3dImageUrl ? (
                             <img src={frame.generated3dImageUrl} alt={`Generated 3D for scene at ${frame.timestamp.toFixed(2)}s`} className="w-full h-full object-cover" />
                          ) : (
                            <p className="text-sm">3D render will appear here</p>
                          )}
                      </div>
                       <div className="flex gap-2">
                         <button
                            onClick={() => handleGenerate3dForSceneFrame(frame.id)}
                            disabled={frame.isGenerating3d || isGeneratingAll}
                            className="w-full flex-1 flex items-center justify-center gap-2 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white font-semibold rounded-md text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                         >
                            {frame.isGenerating3d ? (
                                <>
                                  <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                </>
                            ) : (
                                <CubeIcon className="w-4 h-4" />
                            )}
                            <span>{frame.isGenerating3d ? '...' : 'Generate 3D'}</span>
                         </button>
                         {frame.generated3dImageUrl && !frame.isGenerating3d && (
                           <button
                             onClick={() => handleDownloadImage(frame.generated3dImageUrl!, frame.timestamp)}
                             className="p-2 bg-gray-600 hover:bg-gray-500 text-white rounded-md transition-colors"
                             aria-label="Download 3D image"
                           >
                             <DownloadIcon className="w-5 h-5" />
                           </button>
                         )}
                       </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
