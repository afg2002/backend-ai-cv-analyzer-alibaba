const axios = require('axios');

const QWEN_API_KEY = process.env.QWEN_API_KEY;
const QWEN_API_BASE_URL = process.env.QWEN_API_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

// Model constants
const MODELS = {
  VL_OCR: 'qwen-vl-ocr',
  VL_PLUS: 'qwen-vl-plus',
  PLUS: 'qwen-plus'
};

// Language configuration
const LANGUAGES = {
  indonesian: {
    code: 'id',
    name: 'Bahasa Indonesia',
    response: 'Jawab dalam Bahasa Indonesia.',
    label: 'Indonesian'
  },
  english: {
    code: 'en', 
    name: 'English',
    response: 'Respond in English.',
    label: 'English'
  }
};

const DEFAULT_LANGUAGE = process.env.DEFAULT_LANGUAGE || 'indonesian';

function getLanguageConfig(lang) {
  const languageKey = lang && LANGUAGES[lang] ? lang : DEFAULT_LANGUAGE;
  return LANGUAGES[languageKey];
}

/**
 * Call Qwen API for text generation
 */
async function callQwen(prompt, systemPrompt = '') {
  try {
    console.log('[Qwen] Calling API with model:', MODELS.PLUS);
    
    const response = await axios.post(
      `${QWEN_API_BASE_URL}/chat/completions`,
      {
        model: MODELS.PLUS,
        messages: [
          { role: 'system', content: systemPrompt || 'You are an AI assistant specialized in resume optimization and job applications.' },
          { role: 'user', content: prompt }
        ],
        max_tokens: 6000,
        temperature: 0.7
      },
      {
        headers: {
          'Authorization': `Bearer ${QWEN_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    console.log('[Qwen] Response received, tokens used:', response.data.usage?.total_tokens);
    return response.data.choices[0].message.content;
  } catch (error) {
    console.error('[Qwen] API Error:', error.response?.data || error.message);
    throw new Error('Failed to call Qwen API: ' + error.message);
  }
}

/**
 * Extract text from PDF using pdf-parse
 */
async function extractTextFromPdf(pdfBuffer) {
  const pdf = require('pdf-parse');
  const dataBuffer = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer);
  const data = await pdf(dataBuffer);
  return data.text;
}

/**
 * Extract text from resume using Qwen VL OCR
 */
async function extractResumeData(pdfBuffer, fileType, language = DEFAULT_LANGUAGE) {
  const lang = getLanguageConfig(language);
  
  const systemPrompt = `You are an expert at analyzing resumes.
Always respond in ${lang.name}.
Extract structured information and return ONLY valid JSON with this exact structure:
{
  "personalInfo": {"name": "", "email": "", "phone": "", "location": ""},
  "summary": "",
  "workExperience": [{"company": "", "title": "", "duration": "", "description": ""}],
  "education": [{"institution": "", "degree": "", "year": ""}],
  "skills": {"technical": [], "soft": []},
  "certifications": []
}

Return JSON only, no markdown, no extra text.`;

  try {
    let extractedText;

    if (fileType === 'pdf') {
      console.log('[ResumeExtract] Extracting text from PDF...');
      extractedText = await extractTextFromPdf(pdfBuffer);
      console.log('[ResumeExtract] PDF text extracted, length:', extractedText.length);
    } else {
      console.log('[ResumeExtract] Using Qwen VL OCR for image...');
      const mimeType = fileType === 'png' ? 'image/png' : 'image/jpeg';
      const response = await axios.post(
        `${QWEN_API_BASE_URL}/chat/completions`,
        {
          model: MODELS.VL_OCR,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: [
              { type: 'text', text: 'Extract all text from this resume image. Return the raw text only.' },
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${pdfBuffer.toString('base64')}` } }
            ]}
          ],
          max_tokens: 4000
        },
        {
          headers: {
            'Authorization': `Bearer ${QWEN_API_KEY}`,
            'Content-Type': 'application/json'
          }
        }
      );
      
      extractedText = response.data.choices[0].message.content;
    }

    console.log('[ResumeExtract] Calling Qwen to structure data...');
    const response = await axios.post(
      `${QWEN_API_BASE_URL}/chat/completions`,
      {
        model: MODELS.PLUS,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Extract structured information from this resume and return JSON only:\n\n${extractedText} ${lang.response}` }
        ],
        max_tokens: 4000
      },
      {
        headers: {
          'Authorization': `Bearer ${QWEN_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const result = response.data.choices[0].message.content;
    console.log('[ResumeExtract] Extraction complete');
    return result;
  } catch (error) {
    console.error('[ResumeExtract] Error:', error.response?.data || error.message);
    throw new Error('Failed to extract resume data: ' + error.message);
  }
}

/**
 * Analyze job requirements using Qwen
 */
async function analyzeJobRequirements(jobDescription, language = DEFAULT_LANGUAGE) {
  const lang = getLanguageConfig(language);
  
  const systemPrompt = `You are an expert at analyzing job descriptions.
Always respond in ${lang.name}.
Extract requirements and return ONLY valid JSON with this exact structure:
{
  "required_skills": {"technical": [], "soft": []},
  "required_experience": "",
  "required_education": "",
  "key_responsibilities": [],
  "ats_keywords": []
}

Return JSON only, no markdown, no extra text.`;

  const userPrompt = `Analyze this job description and return JSON only:\n\n${jobDescription}

${lang.response}`;

  return await callQwen(userPrompt, systemPrompt);
}

/**
 * Calculate ATS score
 */
async function calculateAtsScore(resumeData, jobRequirements, language = DEFAULT_LANGUAGE) {
  const lang = getLanguageConfig(language);
  
  const systemPrompt = `You are an ATS (Applicant Tracking System) expert.
Always respond in ${lang.name}.
Analyze the match between a resume and job requirements.
Return ONLY valid JSON with this exact structure (no markdown, no extra text):
{
  "ats_score": number (0-100),
  "match_percentage": number (0-100),
  "keywords_match": number (0-100),
  "skills_match": number (0-100),
  "experience_match": number (0-100),
  "education_match": number (0-100),
  "missing_keywords": ["keyword1", "keyword2"],
  "strengths": ["strength1", "strength2"],
  "weaknesses": ["weakness1", "weakness2"],
  "recommendations": ["recommendation1", "recommendation2"]
}`;

  const userPrompt = `Resume: ${JSON.stringify(resumeData)}
Job Requirements: ${JSON.stringify(jobRequirements)}

Calculate ATS score and return JSON only. ${lang.response}`;

  return await callQwen(userPrompt, systemPrompt);
}

/**
 * Optimize resume using Qwen
 */
async function optimizeResume(resumeData, jobRequirements, options = {}) {
  const { tone = 'professional', length = 'detailed', focus = 'balanced', language = DEFAULT_LANGUAGE } = options;
  const lang = getLanguageConfig(language);

  const systemPrompt = `You are an expert resume writer.
Always respond in ${lang.name}.
Optimize the resume to better match the job requirements.
Return ONLY valid JSON with this exact structure (no markdown, no extra text):
{
  "optimized_resume": "Full optimized resume text with all sections (summary, experience, education, skills)",
  "changes_made": [
    {"section": "summary", "change": "What was changed"},
    {"section": "experience", "change": "What was changed"}
  ]
}

Guidelines:
- Maintain truthfulness and accuracy
- Use action verbs and quantify achievements
- Incorporate relevant keywords naturally from job requirements
- Improve clarity and impact
- Keep it concise but comprehensive`;

  const userPrompt = `Original Resume: ${JSON.stringify(resumeData)}
Target Job: ${JSON.stringify(jobRequirements)}
Tone: ${tone}
Length: ${length}
Focus: ${focus}

Return JSON only. ${lang.response}`;

  return await callQwen(userPrompt, systemPrompt);
}

/**
 * Generate cover letter using Qwen
 */
async function generateCoverLetter(resumeData, jobRequirements, options = {}) {
  const { tone = 'professional', length = 'medium', language = DEFAULT_LANGUAGE } = options;
  const lang = getLanguageConfig(language);

  console.log('[CoverLetter] Starting generation with options:', { tone, length, language: lang.name });
  console.log('[CoverLetter] Resume data keys:', Object.keys(resumeData));
  console.log('[CoverLetter] Job requirements keys:', Object.keys(jobRequirements));

  const systemPrompt = `You are an expert cover letter writer.
Always respond in ${lang.name}.
Generate a compelling cover letter that:
- Addresses the hiring manager professionally
- Highlights relevant experience and skills from resume
- Shows enthusiasm for the role and company
- Connects resume strengths to job requirements
- Uses proper cover letter structure (intro, body, closing)

Use markdown formatting for better readability:
- **bold** for emphasis
- Line breaks between paragraphs

Tone: ${tone}
Length: ${length === 'short' ? '3 paragraphs' : length === 'long' ? '5 paragraphs' : '4 paragraphs'}

Return ONLY the cover letter text, no JSON.`;

  const userPrompt = `My Resume: ${JSON.stringify(resumeData)}
Target Job: ${JSON.stringify(jobRequirements)}

Write a cover letter for this position. ${lang.response}`;

  console.log('[CoverLetter] Calling Qwen API...');
  const result = await callQwen(userPrompt, systemPrompt);
  console.log('[CoverLetter] Generation complete, result length:', result.length);
  
  return result;
}

module.exports = {
  callQwen,
  extractResumeData,
  analyzeJobRequirements,
  calculateAtsScore,
  optimizeResume,
  generateCoverLetter,
  LANGUAGES,
  DEFAULT_LANGUAGE
};
