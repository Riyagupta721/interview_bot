import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { Send, User, Bot, Play, LogOut, Loader2, Mic, MicOff, CheckCircle, Clock, Code } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import Avatar from './Avatar';

const API_BASE = 'http://localhost:8000';

// Speech Recognition setup
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const recognition = SpeechRecognition ? new SpeechRecognition() : null;

function App() {
    const [step, setStep] = useState('landing'); // landing, precheck, intro, interview, conclusion
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isListening, setIsListening] = useState(false);
    const [performance, setPerformance] = useState(null);
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [error, setError] = useState(null);
    const [description, setDescription] = useState('');
    const [isDescriptionSaved, setIsDescriptionSaved] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const [isCodeMode, setIsCodeMode] = useState(false);
    const [isSavingCode, setIsSavingCode] = useState(false);
    const scrollRef = useRef(null);
    const timerRef = useRef(null);

    // Proctoring Monitor State & Refs
    const videoRef = useRef(null);
    const [isVideoReady, setIsVideoReady] = useState(false);
    const [faceDetectionStatus, setFaceDetectionStatus] = useState('Initializing camera...');
    const [canProceedToInterview, setCanProceedToInterview] = useState(false);
    const [warningsCount, setWarningsCount] = useState(0);
    const [activeWarning, setActiveWarning] = useState(null);
    const [isProctoringPaused, setIsProctoringPaused] = useState(false);
    const proctorIntervalRef = useRef(null);
    const noFaceConsecutiveChecks = useRef(0); // For attention monitoring delays
    const avatarVideoRef = useRef(null);
    const currentVisemeRef = useRef('viseme_sil'); // Drives lip-sync in Avatar

    // Control the Avatar Video playback based on speech state
    useEffect(() => {
        if (avatarVideoRef.current) {
            if (isSpeaking) {
                avatarVideoRef.current.play().catch(e => console.warn("Video play interrupted:", e));
            } else {
                avatarVideoRef.current.pause();
            }
        }
    }, [isSpeaking]);

    // Load face-api models
    useEffect(() => {
        const loadModels = async () => {
            if (window.faceapi) {
                try {
                    await window.faceapi.nets.tinyFaceDetector.loadFromUri('/models');
                    console.log("Face API models loaded successfully");
                } catch (err) {
                    console.error("Error loading face API models:", err);
                }
            } else {
                setTimeout(loadModels, 500); // Retry until CDN script loads
            }
        };
        loadModels();
    }, []);

    // Warn utility
    const triggerWarning = (reason) => {
        if (isProctoringPaused || step !== 'interview') return; // Don't re-trigger if already paused

        setIsProctoringPaused(true); // Pause interview interaction
        stopTimer();
        if (isListening) toggleListening();

        setWarningsCount(prev => prev + 1);
        setActiveWarning(reason);
        // We will pause the bot verbally (not strictly necessary but adds to UX)
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }

        // Send warning to backend
        axios.post(`${API_BASE}/proctor_warning`, { warning: reason })
            .catch(err => console.error("Failed to log proctoring warning to backend", err));
    };

    // Continuous face detection loop
    useEffect(() => {
        if (!isVideoReady || !window.faceapi || !videoRef.current) return;

        const checkFace = async () => {
            if (videoRef.current.paused || videoRef.current.ended) return;

            try {
                const faces = await window.faceapi.detectAllFaces(
                    videoRef.current,
                    new window.faceapi.TinyFaceDetectorOptions()
                );

                if (step === 'precheck') {
                    if (faces.length === 1) {
                        setFaceDetectionStatus("Face detected. Ready to start.");
                        setCanProceedToInterview(true);
                    } else if (faces.length === 0) {
                        setFaceDetectionStatus("No face detected. Please adjust your camera.");
                        setCanProceedToInterview(false);
                    } else {
                        setFaceDetectionStatus("Multiple faces detected. Ensure only one person is in frame.");
                        setCanProceedToInterview(false);
                    }
                } else if (step === 'interview' && !isProctoringPaused) {
                    // Proctoring rules during interview
                    if (faces.length === 0) {
                        // Attention Monitoring: We delay warning by a few successive checks, representing a "Significant Duration" ~ 5 seconds. (Since interval is 2.5s)
                        noFaceConsecutiveChecks.current += 1;
                        if (noFaceConsecutiveChecks.current >= 2) {
                            triggerWarning("Attention shift detected! You have been looking away from the camera for a significant duration.");
                            noFaceConsecutiveChecks.current = 0; // Reset after warning
                        }
                    } else if (faces.length > 1) {
                        noFaceConsecutiveChecks.current = 0; // Reset
                        triggerWarning("Multiple faces detected in frame. Only one person is permitted.");
                    } else {
                        noFaceConsecutiveChecks.current = 0; // Reset, all is good.
                    }
                }
            } catch (err) {
                console.warn("Face detection error:", err);
            }
        };

        // Run check every 2.5 seconds
        proctorIntervalRef.current = setInterval(checkFace, 2500);

        return () => {
            if (proctorIntervalRef.current) clearInterval(proctorIntervalRef.current);
        };
    }, [isVideoReady, step, isProctoringPaused]);

    // Tab Switching tracking
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.hidden && step === 'interview' && !isProctoringPaused) {
                console.log("PROCTOR LOG: Tab switched away");
                triggerWarning("Browser tab or window changed. Please stay on this page.");
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [step, isProctoringPaused]);

    // Camera track ended tracking
    useEffect(() => {
        if (videoRef.current && videoRef.current.srcObject) {
            const tracks = videoRef.current.srcObject.getVideoTracks();
            if (tracks.length > 0) {
                tracks[0].onended = () => {
                    if (step === 'interview' && !isProctoringPaused) {
                        triggerWarning("Camera turned off. Please keep your camera active.");
                    }
                };
            }
        }
    }, [isVideoReady, step, isProctoringPaused]);

    // Phoneme → Viseme helper (mirrors Avatar.jsx mapping)
    const charToVisemeName = (char) => {
        const map = {
            a: 'viseme_aa', e: 'viseme_E', i: 'viseme_I', o: 'viseme_O', u: 'viseme_U',
            b: 'viseme_PP', m: 'viseme_PP', p: 'viseme_PP',
            f: 'viseme_FF', v: 'viseme_FF',
            d: 'viseme_DD', t: 'viseme_DD', n: 'viseme_nn', l: 'viseme_nn',
            s: 'viseme_SS', z: 'viseme_SS',
            k: 'viseme_kk', g: 'viseme_kk', c: 'viseme_kk',
            r: 'viseme_RR', h: 'viseme_aa', w: 'viseme_U', y: 'viseme_I',
        };
        return map[(char || '').toLowerCase()] || 'viseme_sil';
    };

    // Speech Synthesis
    const speak = (text) => {
        if ('speechSynthesis' in window) {
            setIsSpeaking(true); // Set synchronously to block AUTO-LISTEN immediately
            window.speechSynthesis.cancel();
            const utterance = new SpeechSynthesisUtterance(text);
            const voices = window.speechSynthesis.getVoices();

            // Priority list for male-sounding voices
            const maleVoice = voices.find(v =>
                v.name.includes('Male') ||
                v.name.includes('Guy') ||
                v.name.includes('David') ||
                v.name.includes('Microsoft Stefan')
            );

            if (maleVoice) utterance.voice = maleVoice;
            utterance.rate = 1.0;
            utterance.pitch = 0.95;

            utterance.onstart = () => setIsSpeaking(true);
            utterance.onend = () => {
                currentVisemeRef.current = 'viseme_sil'; // reset mouth to neutral
                setIsSpeaking(false);
            };

            // Real-time phoneme extraction via word boundary events
            utterance.onboundary = (event) => {
                if (event.name === 'word' && text) {
                    const word = text.substring(event.charIndex, event.charIndex + (event.charLength || 1));
                    const firstChar = (word[0] || '').toLowerCase();
                    currentVisemeRef.current = charToVisemeName(firstChar);
                }
            };

            window.speechSynthesis.speak(utterance);
        }
    };

    const stopTimer = () => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
    };

    const startTimer = () => {
        stopTimer();
        setSeconds(0);
        timerRef.current = setInterval(() => {
            setSeconds(prev => prev + 1);
        }, 1000);
    };

    // Pre-load voices for browser support
    useEffect(() => {
        const loadVoices = () => {
            window.speechSynthesis.getVoices();
        };
        loadVoices();
        window.speechSynthesis.onvoiceschanged = loadVoices;
    }, []);

    // AUTO-LISTEN: Trigger microphone when bot stops speaking
    useEffect(() => {
        if (!isSpeaking && step === 'interview' && !isLoading && !isProctoringPaused) {
            console.info("DEBUG: Bot stopped speaking. Activating microphone and timer...");
            startTimer(); // Start tracking response time
            const timer = setTimeout(() => {
                if (!isListening) {
                    toggleListening();
                }
            }, 800);
            return () => {
                clearTimeout(timer);
            };
        }
    }, [isSpeaking, step, isLoading, isProctoringPaused]);

    // Speech Recognition Logic
    useEffect(() => {
        if (!recognition) return;

        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = 'en-US';

        recognition.onresult = (event) => {
            const transcript = event.results[0][0].transcript;
            console.info("DEBUG: Captured Transcript:", transcript);
            setInput(transcript);
            setIsListening(false);
            // AUTOMATIC CHAT API CALL
            handleSend(null, transcript);
        };

        recognition.onerror = (event) => {
            console.error("DEBUG: Speech Error:", event.error);
            setIsListening(false);
            // If it's a "no-speech" error during interview, restart automatically
            if (event.error === 'no-speech' && step === 'interview' && !isSpeaking) {
                console.info("DEBUG: No speech detected, retrying listening...");
                setTimeout(() => toggleListening(), 1500);
            }
        };

        recognition.onend = () => {
            console.info("DEBUG: Recognition ended");
            setIsListening(false);
        };
    }, [step, isSpeaking, isLoading]);

    const toggleListening = () => {
        if (!recognition) {
            console.warn("DEBUG: Recognition not supported");
            return;
        }
        try {
            if (isListening) {
                recognition.stop();
                setIsListening(false);
            } else {
                recognition.start();
                setIsListening(true);
            }
        } catch (e) {
            console.error("DEBUG: Recognition Error:", e.message);
        }
    };

    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
    }, [messages]);

    const startPreCheck = async () => {
        setStep('precheck');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
            }
        } catch (err) {
            console.error("Camera access denied:", err);
            setFaceDetectionStatus("Camera access is required for proctoring.");
        }
    };

    const startInterview = async () => {
        if (step === 'precheck' && !isVideoReady) {
            return;
        }
        setIsLoading(true);
        setError(null);
        try {
            // Only send description if it's been explicitly saved/applied
            const payload = isDescriptionSaved ? { description } : {};
            const resp = await axios.post(`${API_BASE}/start`, payload);
            setMessages([{ role: 'interviewer', content: resp.data.message }]);
            setStep('interview'); // Move directly to interview step
            setIsSpeaking(true); // Synchronously block AUTO-LISTEN
            // Small delay to ensure step change renders before speaking
            setTimeout(() => {
                // Explicitly trigger video play here since the DOM may not have been ready
                // when isSpeaking was set above (React batches renders)
                if (avatarVideoRef.current) {
                    avatarVideoRef.current.play().catch(e => console.warn("Intro video play failed:", e));
                }
                speak(resp.data.message);
            }, 500);
        } catch (err) {
            console.error("Failed to start", err);
            setError("Failed to start interview. Check backend.");
        } finally {
            setIsLoading(false);
        }
    };

    const handleSend = async (e, directText = null) => {
        if (e) e.preventDefault();

        if (isProctoringPaused) return; // Block input if paused

        const msgText = (directText || input).trim();

        if (!msgText || isLoading) return;

        stopTimer();
        const response_seconds = seconds;
        const combinedMsg = isCodeMode ? `[CODE SUBMITTED]\n${msgText}` : msgText;

        setError(null);
        setMessages(prev => [...prev, { role: 'user', content: combinedMsg }]);
        setIsLoading(true);

        // Keep input visible for a moment if it came from speech
        if (!directText) setInput('');

        try {
            const resp = await axios.post(`${API_BASE}/chat`, {
                message: combinedMsg,
                response_seconds: response_seconds
            });
            const botMsg = resp.data.message;

            setMessages(prev => [...prev, { role: 'interviewer', content: botMsg }]);

            if (resp.data.step === 'conclusion') {
                setStep('conclusion');
                setPerformance(resp.data.performance);
                // Do not speak the report/summary
            } else {
                setStep(resp.data.step);
                speak(botMsg);
            }
        } catch (err) {
            console.error("DEBUG: API Call Failed:", err);
            setError(err.message || "Failed to connect to interviewer.");
            const errorMsg = "I'm having trouble connecting. Let's try again.";
            setMessages(prev => [...prev, { role: 'interviewer', content: errorMsg }]);
            speak(errorMsg);
        } finally {
            setIsLoading(false);
        }
    };

    const saveCode = async () => {
        if (!input.trim() || isSavingCode) return;
        setIsSavingCode(true);
        try {
            await axios.post(`${API_BASE}/save_code`, { code: input });
            // Show temporary "Saved!" feedback
            setTimeout(() => setIsSavingCode(false), 2000);
        } catch (err) {
            console.error("Failed to save code", err);
            setIsSavingCode(false);
        }
    };

    return (
        <div className="glass-card chat-container">
            <AnimatePresence mode="wait">
                {step === 'landing' && (
                    <motion.div
                        key="landing"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 1.1 }}
                        className="start-screen"
                    >
                        <Bot size={64} className="title" style={{ display: 'block', margin: '0 auto 1rem' }} />
                        <h1 className="title">Virtual Avatar Interview</h1>
                        <p>Experience a lifelike professional interview with our AI-powered human avatar. Speak naturally for a realistic simulated experience.</p>

                        <div style={{ maxWidth: '500px', margin: '0 auto 1.5rem', textAlign: 'left' }}>
                            <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                                (Optional) Job Description or Interview Context:
                            </label>
                            <textarea
                                value={description}
                                onChange={(e) => {
                                    setDescription(e.target.value);
                                    setIsDescriptionSaved(false); // Reset if changed
                                }}
                                placeholder="Paste the job description or describe what you want to be interviewed for..."
                                style={{
                                    width: '100%',
                                    height: '80px',
                                    background: 'rgba(255,255,255,0.05)',
                                    border: '1px solid var(--glass-border)',
                                    borderRadius: '12px',
                                    padding: '1rem',
                                    color: 'white',
                                    fontFamily: 'inherit',
                                    resize: 'none',
                                    outline: 'none',
                                    marginBottom: '0.8rem'
                                }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '1rem' }}>
                                {isDescriptionSaved && (
                                    <span style={{ color: 'var(--accent)', fontSize: '0.85rem', display: 'flex', alignItems: 'center' }}>
                                        <CheckCircle size={14} style={{ marginRight: '4px' }} />
                                        Context Applied!
                                    </span>
                                )}
                                <button
                                    onClick={() => setIsDescriptionSaved(true)}
                                    disabled={!description.trim()}
                                    style={{
                                        padding: '0.5rem 1rem',
                                        fontSize: '0.9rem',
                                        background: isDescriptionSaved ? 'var(--accent)' : 'var(--primary)'
                                    }}
                                >
                                    {isDescriptionSaved ? 'Saved' : 'Save Context'}
                                </button>
                            </div>
                        </div>

                        <button onClick={startPreCheck} className="start-btn" style={{ padding: '1rem 2rem', fontSize: '1.2rem' }}>
                            {isLoading ? <Loader2 className="animate-spin mr-2" /> : <Play className="mr-2" size={20} />}
                            Begin Interview
                        </button>
                    </motion.div>
                )}

                {step === 'precheck' && (
                    <motion.div
                        key="precheck"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 1.1 }}
                        className="start-screen"
                        style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}
                    >
                        <h2 className="title" style={{ fontSize: '1.8rem', marginBottom: '1rem' }}>Proctoring System Check</h2>
                        <p style={{ marginBottom: '2rem', color: 'var(--text-muted)' }}>
                            Please ensure your face is clearly visible before starting the interview.
                        </p>
                        <div style={{
                            width: '320px',
                            height: '240px',
                            background: '#000',
                            borderRadius: '12px',
                            overflow: 'hidden',
                            position: 'relative',
                            border: isVideoReady ? '2px solid #10b981' : '2px solid var(--glass-border)'
                        }}>
                            <video
                                ref={videoRef}
                                autoPlay
                                playsInline
                                muted
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onPlay={() => setIsVideoReady(true)}
                            />
                            {/* Overlay status text */}
                            <div style={{
                                position: 'absolute',
                                bottom: '10px',
                                left: '50%',
                                transform: 'translateX(-50%)',
                                background: 'rgba(0,0,0,0.7)',
                                padding: '5px 15px',
                                borderRadius: '20px',
                                fontSize: '0.85rem',
                                color: (canProceedToInterview || isVideoReady) ? '#10b981' : '#f59e0b',
                                whiteSpace: 'nowrap'
                            }}>
                                {(!window.faceapi || faceDetectionStatus === 'Initializing camera...') ? (isVideoReady ? "Camera active. Ready to proceed." : "Initializing camera...") : faceDetectionStatus}
                            </div>
                        </div>

                        <button
                            onClick={startInterview}
                            className="start-btn"
                            disabled={!isVideoReady || isLoading}
                            style={{
                                marginTop: '2rem',
                                padding: '1rem 2rem',
                                fontSize: '1.1rem',
                                background: isVideoReady ? 'var(--primary)' : 'rgba(255,255,255,0.1)',
                                cursor: isVideoReady ? 'pointer' : 'not-allowed',
                                opacity: isVideoReady ? 1 : 0.5
                            }}
                        >
                            {isLoading ? <Loader2 className="animate-spin mr-2" /> : <CheckCircle className="mr-2" size={20} />}
                            Proceed to Interview
                        </button>
                    </motion.div>
                )}

                {(step === 'intro' || step === 'interview') && (
                    <motion.div
                        key="chat"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="messages-wrapper"
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            flex: 1,                 // ✅ fills available space properly
                            width: '100%',
                            position: 'relative',
                            overflowY: 'auto'        // ✅ enables scrollbar
                        }}
                    >
                        {/* Proctoring Warning Overlay */}
                        <AnimatePresence>
                            {isProctoringPaused && (
                                <motion.div
                                    initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
                                    animate={{ opacity: 1, backdropFilter: 'blur(8px)' }}
                                    exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
                                    style={{
                                        position: 'absolute',
                                        inset: 0,
                                        background: 'rgba(0,0,0,0.85)',
                                        zIndex: 100,
                                        display: 'flex',
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        padding: '2rem'
                                    }}
                                >
                                    <div style={{
                                        background: 'rgba(239, 68, 68, 0.1)',
                                        border: '1px solid #ef4444',
                                        borderRadius: '16px',
                                        padding: '3rem 2rem',
                                        textAlign: 'center',
                                        maxWidth: '450px'
                                    }}>
                                        <div style={{ color: '#ef4444', marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}>
                                            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><line x1="12" x2="12" y1="9" y2="13" /><line x1="12" x2="12.01" y1="17" y2="17" /></svg>
                                        </div>
                                        <h2 style={{ fontSize: '1.5rem', marginBottom: '1rem', color: '#f87171' }}>Proctoring Notice</h2>
                                        <p style={{ marginBottom: '1.5rem', lineHeight: '1.6' }}>
                                            {activeWarning}
                                        </p>

                                        <div style={{ padding: '1rem', background: 'rgba(255,255,255,0.05)', borderRadius: '8px', marginBottom: '2rem', fontSize: '0.9rem' }}>
                                            {warningsCount === 1 && "Warning 1: This behavior has been logged. Please follow instructions."}
                                            {warningsCount === 2 && "Warning 2: Strict warning. Further violations may impact your session."}
                                            {warningsCount === 3 && "Warning 3: Your session may be terminated for multiple violations."}
                                            {warningsCount >= 4 && "FINAL WARNING: This session has been flagged for review due to multiple integrity violations."}
                                        </div>

                                        <button
                                            onClick={() => {
                                                setIsProctoringPaused(false);
                                                setActiveWarning(null);
                                                speak("Returning to the interview."); // brief resumption message
                                            }}
                                            style={{
                                                padding: '0.8rem 2rem',
                                                background: '#ef4444',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '8px',
                                                fontSize: '1rem',
                                                fontWeight: 'bold',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            Acknowledge & Resume
                                        </button>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>

                        {/* Header with Timer and End Button */}
                        <div style={{ padding: '1rem', borderBottom: '1px solid var(--glass-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: seconds > 45 ? '#f87171' : 'var(--text-muted)' }}>
                                <Clock size={18} />
                                <span style={{ fontWeight: 600 }}>{seconds}s</span>
                            </div>
                            <button
                                onClick={() => handleSend(null, "stop interview")}
                                style={{ background: 'rgba(239, 68, 68, 0.2)', border: '1px solid rgba(239,68,68,0.3)', color: '#f87171', fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
                            >
                                End Interview
                            </button>
                        </div>

                        {/* Avatar Section */}
                        <div className="avatar-display" style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: '2rem' }}>
                            <motion.div
                                className="avatar-frame"
                                style={{
                                    width: '420px',
                                    height: '420px',
                                    borderRadius: '24px',
                                    border: '2px solid var(--glass-border)',
                                    overflow: 'hidden',
                                    background: 'rgba(0,0,0,0.2)',
                                    position: 'relative',
                                    display: 'flex',
                                    justifyContent: 'center',
                                    alignItems: 'center',
                                    boxShadow: isSpeaking
                                        ? '0 0 50px rgba(99,102,241,0.4)'
                                        : '0 0 20px rgba(0,0,0,0.2)',
                                    transition: 'box-shadow 0.3s ease'
                                }}
                            >
                                {/* 3D Lip-Sync Avatar */}
                                <Avatar
                                    isSpeaking={isSpeaking}
                                    isListening={isListening}
                                />

                                {isSpeaking && (
                                    <div style={{
                                        position: 'absolute',
                                        bottom: '30px',
                                        left: '50%',
                                        transform: 'translateX(-50%)',
                                        display: 'flex',
                                        gap: '4px',
                                        background: 'rgba(0,0,0,0.7)',
                                        padding: '12px 20px',
                                        borderRadius: '25px',
                                        backdropFilter: 'blur(8px)',
                                        border: '1px solid rgba(255,255,255,0.1)',
                                        boxShadow: '0 10px 30px rgba(0,0,0,0.5)'
                                    }}>
                                        {[...Array(12)].map((_, i) => (
                                            <motion.div
                                                key={i}
                                                animate={{
                                                    height: [
                                                        `${Math.random() * 10 + 5}px`,
                                                        `${Math.random() * 30 + 10}px`,
                                                        `${Math.random() * 10 + 5}px`
                                                    ]
                                                }}
                                                transition={{
                                                    repeat: Infinity,
                                                    duration: 0.3 + Math.random() * 0.2,
                                                    delay: i * 0.05
                                                }}
                                                style={{
                                                    width: '3px',
                                                    background: 'linear-gradient(to top, var(--primary), var(--accent))',
                                                    borderRadius: '2px'
                                                }}
                                            />
                                        ))}
                                    </div>
                                )}
                            </motion.div>

                            <div className="status-indicator">
                                {isSpeaking ? (
                                    <span style={{ color: 'var(--primary)', fontWeight: 600, letterSpacing: '2px' }}>INTERVIEWER SPEAKING...</span>
                                ) : isListening ? (
                                    <span style={{ color: 'var(--accent)', fontWeight: 600, letterSpacing: '2px' }}>LISTENING TO YOU...</span>
                                ) : (
                                    <span style={{ opacity: 0.5 }}>AWAITING YOUR RESPONSE</span>
                                )}
                            </div>
                        </div>

                        {/* Recent Transcript (Subtle) */}
                        <div style={{
                            height: '50px',
                            textAlign: 'center',
                            padding: '0 20px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}>
                            <AnimatePresence>
                                {input && (
                                    <motion.div
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        exit={{ opacity: 0 }}
                                        style={{
                                            background: 'rgba(255,255,255,0.1)',
                                            padding: '8px 20px',
                                            borderRadius: '15px',
                                            fontSize: '0.9rem',
                                            fontStyle: 'italic',
                                            border: '1px solid rgba(255,255,255,0.1)'
                                        }}
                                    >
                                        <span style={{ opacity: 0.6, marginRight: '8px' }}>You said:</span>
                                        {input}
                                    </motion.div>
                                )}
                            </AnimatePresence>
                        </div>

                        <form onSubmit={handleSend} className="input-area" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                                    <button
                                        type="button"
                                        onClick={() => setIsCodeMode(!isCodeMode)}
                                        style={{
                                            padding: '0.5rem 1rem',
                                            fontSize: '0.8rem',
                                            borderRadius: '10px',
                                            background: isCodeMode ? 'var(--accent)' : 'rgba(99, 102, 241, 0.2)',
                                            color: isCodeMode ? 'white' : 'var(--primary)',
                                            border: `1px solid ${isCodeMode ? 'var(--accent)' : 'var(--primary)'}`,
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                            width: 'fit-content',
                                            transition: 'all 0.3s ease'
                                        }}
                                    >
                                        <Code size={16} />
                                        <span style={{ fontWeight: 600 }}>{isCodeMode ? 'Coding Mode: ON' : 'Switch to Coding'}</span>
                                    </button>

                                    {isCodeMode && (
                                        <button
                                            type="button"
                                            onClick={saveCode}
                                            disabled={isSavingCode || !input.trim()}
                                            style={{
                                                padding: '0.4rem 0.8rem',
                                                fontSize: '0.75rem',
                                                borderRadius: '8px',
                                                background: isSavingCode ? 'var(--primary)' : 'rgba(16, 185, 129, 0.2)',
                                                color: isSavingCode ? 'white' : '#10b981',
                                                border: '1px solid rgba(16, 185, 129, 0.3)',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px'
                                            }}
                                        >
                                            <CheckCircle size={14} />
                                            {isSavingCode ? 'Saved!' : 'Save Progress'}
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end' }}>
                                <textarea
                                    value={input}
                                    onChange={(e) => setInput(e.target.value)}
                                    placeholder={isProctoringPaused ? "Interview paused..." : (isCodeMode ? "Pase your code here..." : (isListening ? "Listening..." : "Speak or type..."))}
                                    disabled={isLoading || isProctoringPaused}
                                    style={{
                                        flex: 1,
                                        minHeight: isCodeMode ? '150px' : '48px',
                                        maxHeight: '300px',
                                        padding: '0.8rem 1rem',
                                        borderRadius: '12px',
                                        background: 'rgba(255,255,255,0.05)',
                                        border: '1px solid var(--glass-border)',
                                        color: 'white',
                                        fontFamily: isCodeMode ? 'monospace' : 'inherit',
                                        fontSize: isCodeMode ? '0.9rem' : '1rem',
                                        resize: 'vertical',
                                        outline: 'none'
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey && !isCodeMode) {
                                            e.preventDefault();
                                            handleSend(e);
                                        }
                                    }}
                                />

                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                    {!isCodeMode && (
                                        <button
                                            type="button"
                                            className={`mic-btn ${isListening ? 'active' : ''}`}
                                            onClick={toggleListening}
                                            disabled={isLoading || isProctoringPaused}
                                            style={{ background: isListening ? '#ef4444' : 'var(--accent)', padding: '0.8rem', borderRadius: '12px' }}
                                        >
                                            {isListening ? <MicOff size={22} /> : <Mic size={22} />}
                                        </button>
                                    )}

                                    <button
                                        type="submit"
                                        disabled={isLoading || !input.trim() || isProctoringPaused}
                                        className="send-btn"
                                        style={{ padding: '0.8rem', borderRadius: '12px' }}
                                    >
                                        {isLoading ? <Loader2 className="animate-spin" size={22} /> : <Send size={22} />}
                                    </button>
                                </div>
                            </div>
                        </form>

                        {error && (
                            <div style={{ color: '#ef4444', fontSize: '0.8rem', textAlign: 'center', marginTop: '10px' }}>
                                Error: {error}
                            </div>
                        )}
                    </motion.div>
                )}

                {step === 'conclusion' && (
                    <motion.div
                        key="conclusion"
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="conclusion-screen"
                    >
                        <h1 className="title">Interview Report</h1>

                        <div className="performance-dashboard">
                            {/* Top Stats */}
                            <div className="stats-grid">
                                <motion.div
                                    initial={{ scale: 0.9, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    transition={{ delay: 0.2 }}
                                    className="stat-card"
                                >
                                    <div className="stat-value">{performance?.score || 0}/10</div>
                                    <div className="stat-label">Overall Score</div>
                                </motion.div>
                                <motion.div
                                    initial={{ scale: 0.9, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    transition={{ delay: 0.3 }}
                                    className="stat-card"
                                >
                                    <div className="stat-value">{performance?.total_questions || 0}</div>
                                    <div className="stat-label">Questions Answered</div>
                                </motion.div>
                            </div>

                            {/* Section Metrics */}
                            {performance?.metrics && (
                                <div className="metrics-section">
                                    <h3 style={{ marginBottom: '1.5rem', color: 'var(--text-main)' }}>Section-wise Performance</h3>
                                    {Object.entries(performance.metrics).map(([key, value], idx) => (
                                        <div key={key} className="metric-row">
                                            <div className="metric-header">
                                                <span style={{ textTransform: 'capitalize' }}>{key.replace('_', ' ')}</span>
                                                <span style={{ color: 'var(--accent)', fontWeight: 'bold' }}>{value}/10</span>
                                            </div>
                                            <div className="progress-bg">
                                                <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${(value / 10) * 100}%` }}
                                                    transition={{ duration: 1, delay: 0.5 + idx * 0.1 }}
                                                    className="progress-fill"
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* Detailed Summary */}
                            <div className="summary-text" style={{ marginBottom: '1.5rem' }}>
                                <h3>Expert Feedback</h3>
                                {messages[messages.length - 1].content.split('\n').map((line, i) => (
                                    <p key={i} style={{ marginBottom: '1rem' }}>{line}</p>
                                ))}
                            </div>

                            {/* Code Assessment Section */}
                            {performance?.code_assessment && (
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1.5rem', borderRadius: '15px', border: '1px solid var(--glass-border)', marginBottom: '1.5rem' }}>
                                    <h3 style={{ color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1rem' }}>
                                        <Code size={18} />
                                        Coding Assessment
                                    </h3>

                                    <div style={{ display: 'grid', gap: '1rem' }}>
                                        <div style={{ borderLeft: '3px solid #10b981', paddingLeft: '1rem' }}>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Correctness</div>
                                            <div style={{ fontSize: '0.9rem' }}>{performance.code_assessment.correctness}</div>
                                        </div>
                                        <div style={{ borderLeft: '3px solid #6366f1', paddingLeft: '1rem' }}>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Efficiency</div>
                                            <div style={{ fontSize: '0.9rem' }}>{performance.code_assessment.efficiency}</div>
                                        </div>
                                        <div style={{ borderLeft: '3px solid #f59e0b', paddingLeft: '1rem' }}>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Style</div>
                                            <div style={{ fontSize: '0.9rem' }}>{performance.code_assessment.style}</div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {performance.proctor_warnings && performance.proctor_warnings.length > 0 && (
                                <div style={{
                                    background: 'rgba(239, 68, 68, 0.1)',
                                    padding: '1.5rem',
                                    borderRadius: '12px',
                                    marginTop: '2rem',
                                    border: '1px solid rgba(239, 68, 68, 0.3)'
                                }}>
                                    <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem', color: '#f87171', display: 'flex', alignItems: 'center' }}>
                                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><line x1="12" x2="12" y1="9" y2="13" /><line x1="12" x2="12.01" y1="17" y2="17" /></svg>
                                        Integrity & Proctoring Audit
                                    </h3>
                                    <ul style={{ paddingLeft: '1.5rem', color: 'rgba(255,255,255,0.85)', fontSize: '0.9rem' }}>
                                        {performance.proctor_warnings.map((warning, i) => (
                                            <li key={i} style={{ marginBottom: '8px' }}>{warning}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            <div style={{ textAlign: 'center', marginTop: '1rem' }}>
                                <button
                                    onClick={() => {
                                        setStep('landing');
                                        setMessages([]);
                                        setPerformance(null);
                                    }}
                                    className="start-btn"
                                    style={{ padding: '1rem 3rem' }}
                                >
                                    <LogOut className="mr-2" size={18} />
                                    End Session & Return
                                </button>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

export default App;
