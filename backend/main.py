import os
import json
from typing import List, Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from groq import Groq
from dotenv import load_dotenv

load_dotenv()

app = FastAPI()

@app.get("/")
async def root():
    return {"message": "Interviewer Bot Backend is running. Visit /docs for API documentation."}

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure Groq
client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# Load Mock Data
_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(_BASE_DIR, "mock_data.json"), "r") as f:
    COURSE_DATA = json.load(f)

# Interview State Store (In-memory for simplicity)
INTERVIEW_STATE = {
    "is_active": False,
    "history": [],
    "evaluations": [],
    "step": "intro", # intro, interview, conclusion
    "question_count": 0,
    "description": None,
    "code_submission": "",
    "proctoring_warnings": []
}

class UserResponse(BaseModel):
    message: str
    response_seconds: Optional[int] = 0

class CodeSave(BaseModel):
    code: str

class BotResponse(BaseModel):
    message: str
    step: str
    evaluation: Optional[str] = None
    performance: Optional[dict] = None

SYSTEM_PROMPT = """
You are a smart, adaptive human-like AI Interviewer. Your goal is to conduct a natural, professional interview that feels personal and technically relevant.

1. SYSTEM CAPABILITIES & LIMITATIONS:
   - The current system does not include avatar animation, facial expressions, or lip-syncing.
   - The interviewer logic is text-based only. The frontend handles camera access for proctoring.
   - All interview interactions will continue using text without any visual or animated components from the bot itself.

6. CONTEXT-BASED ADAPTATION: 
   - DO NOT conduct a Technical Interview by default.
   - CONDUCT a Technical Interview ONLY IF:
     a) The provided "Job Description/Context" is explicitly for a technical role (e.g., Software Engineer, Data Scientist, Web Developer).
     b) The user mentions technical skills or a coding background in their responses.
   - If NO specific technical context is provided, conduct a General/Behavioral Interview.
   - Follow up based on the user's responses naturally. Only ask for a "preferred programming language" or "code reference" if the conversation has already turned to technical topics.

7. INTERACTIVE GUIDANCE & HINTS:
   - If the user seems stuck or explicitly asks for help, provide subtle hints or guidance rather than giving the full answer immediately.
   - Offer constructive feedback mid-interview to help the user refine their thoughts.

8. EXPERT CODE EVALUATION (ONLY IN TECHNICAL MODE):
   - If the user provides code, evaluate it across:
     a) CORRECTNESS: Logic and syntax.
     b) EFFICIENCY: Big O complexity and performance.
     c) STYLE: Readability and conventions.

9. AUTOMATED CODING QUESTIONS: ONLY if the conversation is technical AND no problem is in the context, provide a standard 'Easy' level problem (e.g., FizzBuzz, String Reversal) after establishing the preferred language.

RESPONSE FORMAT:
You MUST respond in valid JSON:
{{
  "interviewer_response": "What you say next (ONE natural question, focused hint, or feedback)",
  "evaluation": {{
    "score": 1-10,
    "summary": "1-sentence summary including performance/speed",
    "metrics": {{
      "personal": 1-10,
      "communication": 1-10,
      "technical": 1-10, // Set to 0 if not technical session
      "speed": 1-10,
      "code_quality": 1-10 // Set to 0 if not code assignment
    }},
    "code_assessment": {{ // Set all to "N/A" if not technical session
        "correctness": "Feedback on logic/bugs",
        "efficiency": "Feedback on time/space complexity",
        "style": "Feedback on naming/readability"
    }}
  }}
}}
"""

def get_course_context():
    return json.dumps(COURSE_DATA, indent=2)

class StartRequest(BaseModel):
    description: Optional[str] = None

class ProctorWarning(BaseModel):
    warning: str

@app.post("/start")
async def start_interview(req: Optional[StartRequest] = None):
    global INTERVIEW_STATE
    INTERVIEW_STATE = {
        "is_active": True,
        "history": [],
        "evaluations": [],
        "step": "interview",
        "question_count": 0,
        "description": req.description if req else None,
        "proctoring_warnings": []
    }
    
    if INTERVIEW_STATE["description"]:
        intro_msg = f"Hello! I've had a look at the background you provided. Let's dive in. Could you start by introducing yourself and sharing how your skills fit what we're looking for?"
    else:
        intro_msg = "Hello! It's great to meet you. I'm excited to learn more about you today. To get us started, could you please introduce yourself?"
    
    INTERVIEW_STATE["history"].append({"role": "assistant", "content": intro_msg})
    return {"message": intro_msg, "step": "interview"}

@app.post("/proctor_warning")
async def proctor_warning(warning_data: ProctorWarning):
    global INTERVIEW_STATE
    if INTERVIEW_STATE["is_active"]:
        if "proctoring_warnings" not in INTERVIEW_STATE:
            INTERVIEW_STATE["proctoring_warnings"] = []
        INTERVIEW_STATE["proctoring_warnings"].append(warning_data.warning)
    return {"status": "logged"}

@app.post("/chat", response_model=BotResponse)
async def chat(user_resp: UserResponse):
    global INTERVIEW_STATE
    if not INTERVIEW_STATE["is_active"]:
        raise HTTPException(status_code=400, detail="No active interview")

    user_text = user_resp.message.lower()
    print(f"DEBUG: Received User Message: {user_resp.message}")
    INTERVIEW_STATE["history"].append({"role": "user", "content": user_resp.message})

    # End interview trigger (robust to speech recognition errors)
    stop_phrases = ["stop interview", "end interview", "and interview", "finish interview"]
    if any(phrase in user_text for phrase in stop_phrases):
        INTERVIEW_STATE["step"] = "conclusion"
        return await generate_conclusion()

    return await handle_interview_step(user_resp.message, user_resp.response_seconds)

@app.post("/save_code")
async def save_code(data: CodeSave):
    global INTERVIEW_STATE
    INTERVIEW_STATE["code_submission"] = data.code
    return {"status": "saved"}

async def handle_interview_step(user_input: str, response_seconds: int = 0):
    global INTERVIEW_STATE
    
    desc_text = INTERVIEW_STATE.get("description", "No specific job description provided.")
    speed_context = f"The candidate took {response_seconds} seconds to answer." if response_seconds > 0 else "Speed not tracked."
    
    messages = [{"role": "system", "content": SYSTEM_PROMPT.format(
        course_context=get_course_context(),
        description=desc_text
    ) + f"\n\nCURRENT RESPONSE STATS: {speed_context}"}]
    
    for h in INTERVIEW_STATE["history"][-8:]:
        messages.append(h)

    # Force JSON mode
    completion = client.chat.completions.create(
        model="llama-3.3-70b-versatile",
        messages=messages,
        temperature=0.7,
        response_format={"type": "json_object"}
    )
    
    try:
        content = json.loads(completion.choices[0].message.content)
        bot_msg = content.get("interviewer_response", "Let's continue.")
        evaluation = content.get("evaluation")
        
        if evaluation:
            print(f"DEBUG: Scored answer: {evaluation.get('score')}/10")
            INTERVIEW_STATE["evaluations"].append(evaluation)
            
    except Exception as e:
        print(f"ERROR Parsing LLM JSON: {e}")
        bot_msg = completion.choices[0].message.content.strip()

    print(f"DEBUG: Generated Bot Response: {bot_msg}")
    INTERVIEW_STATE["history"].append({"role": "assistant", "content": bot_msg})
    INTERVIEW_STATE["question_count"] += 1
    
    return BotResponse(message=bot_msg, step="interview")

async def generate_conclusion():
    global INTERVIEW_STATE
    INTERVIEW_STATE["is_active"] = False
    
    # Calculate section-wise averages from per-answer evaluations
    metrics_sum = {"personal": 0, "communication": 0, "technical": 0}
    count = len(INTERVIEW_STATE["evaluations"])
    total_score = 0
    
    if count > 0:
        for ev in INTERVIEW_STATE["evaluations"]:
            m = ev.get("metrics", {})
            for key in metrics_sum:
                metrics_sum[key] += m.get(key, 0)
            total_score += ev.get("score", 0)
        
        avg_metrics = {k: round(v/count, 1) for k, v in metrics_sum.items()}
        final_score = round(total_score / count, 1)
    else:
        avg_metrics = metrics_sum
        final_score = 0

    # Add proctoring warnings to final prompt if they exist
    proctor_context = ""
    if len(INTERVIEW_STATE.get("proctoring_warnings", [])) > 0:
        proctor_context = "\n\nCRITICAL PROCTORING NOTICES DETECTED: The candidate trigger the following proctoring warnings during the session. YOU MUST MENTION THESE and include a summary of them under an 'Integrity & Proctoring Warnings' section in your report:\n" + "\n".join(f"- {w}" for w in INTERVIEW_STATE["proctoring_warnings"])
        
    final_code = INTERVIEW_STATE.get("code_submission", "")
    messages = [
        {"role": "system", "content": "You are a professional hiring manager. Analyze the provided evaluation data and write a detailed performance report covering personal, communication, and technical areas. If a coding submission exists, please provide a detailed audit of its correctness, efficiency, and style." + proctor_context},
        {"role": "user", "content": f"Summarize this interview. Evaluations: {json.dumps(INTERVIEW_STATE['evaluations'])}. History: {json.dumps(INTERVIEW_STATE['history'])}. Final Code Submission: {final_code}. Please provide Strengths, Weaknesses, and Actionable Tips."}
    ]
    
    completion = client.chat.completions.create(
        model="llama-3.3-70b-versatile",
        messages=messages,
        temperature=0.5
    )
    
    summary = completion.choices[0].message.content.strip()
    
    # Store warnings in the returned payload so the UI can use them if needed
    warnings_list = INTERVIEW_STATE.get("proctoring_warnings", [])

    return BotResponse(
        message=summary, 
        step="conclusion",
        performance={
            "score": final_score,
            "metrics": avg_metrics,
            "total_questions": INTERVIEW_STATE["question_count"],
            "proctor_warnings": warnings_list
        }
    )

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
