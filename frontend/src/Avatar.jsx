import React, { useEffect, useRef } from "react";

// Simple video avatar component
// Plays the interview video when the interviewer is speaking, pauses when the user is responding.
// The video file should be placed in the public folder (e.g., public/interview_video.mp4).

export default function Avatar({ isSpeaking }) {
    const videoRef = useRef(null);

    // Control playback based on speaking state
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        if (isSpeaking) {
            // Play the video; catch any autoplay restrictions
            video.play().catch((e) => console.warn("Video play interrupted:", e));
        } else {
            video.pause();
        }
    }, [isSpeaking]);

    return (
        <video
            ref={videoRef}
            src="/interview_video.mp4"
            muted
            loop
            style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                borderRadius: "12px",
                background: "rgba(0,0,0,0.2)"
            }}
        />
    );
}