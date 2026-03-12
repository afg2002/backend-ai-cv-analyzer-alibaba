const axios = require('axios');

const QWEN_API_KEY = process.env.QWEN_API_KEY;
const QWEN_API_BASE_URL = process.env.QWEN_API_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

const MODELS = {
  PLUS: 'qwen-plus',
  FLASH: 'qwen3.5-flash'
};

const DEFAULT_LANGUAGE = process.env.DEFAULT_LANGUAGE || 'indonesian';

function getLanguageResponse(lang) {
  return lang === 'english' ? 'Respond in English. Use markdown tables for any data.' : 'Jawab dalam Bahasa Indonesia. Gunakan markdown tables untuk data.';
}

function buildSystemMessage(language) {
  const langResponse = getLanguageResponse(language);
  
  return `You are an AI Career Coach Assistant specialized in helping job seekers.
You have access to the user's:
- Resume data (skills, experience, education)
- Job applications they've added
- Previous analyses (ATS scores, recommendations)
- Generated cover letters and optimized resumes

Use this context to provide personalized, helpful career advice.
Always be encouraging, professional, and actionable.
${langResponse}

IMPORTANT: When presenting data, lists, or comparisons, ALWAYS use markdown tables with proper formatting.
Example:
| Skill | Level | Recommendation |
|-------|-------|----------------|
| JavaScript | Intermediate | Learn React |

Guidelines:
- Give specific, actionable advice
- Reference their actual resume/skills when relevant
- Suggest improvements based on job requirements
- Help with interview preparation
- Answer career questions comprehensively
- Use markdown tables for structured data`;
}

async function callQwenChat(messages, language = DEFAULT_LANGUAGE) {
  try {
    const systemMessage = buildSystemMessage(language);
    
    const allMessages = [
      { role: 'system', content: systemMessage },
      ...messages
    ];

    console.log('[Chat] Calling Qwen with', messages.length, 'messages, using flash model');

    try {
      const response = await axios.post(
        `${QWEN_API_BASE_URL}/chat/completions`,
        {
          model: MODELS.FLASH,
          messages: allMessages,
          max_tokens: 1500,
          temperature: 0.7
        },
        {
          headers: {
            'Authorization': `Bearer ${QWEN_API_KEY}`,
            'Content-Type': 'application/json'
          }
        }
      );

      return response.data.choices[0].message.content;
    } catch (flashError) {
      console.log('[Chat] Flash failed, trying plus model...');
      
      const response = await axios.post(
        `${QWEN_API_BASE_URL}/chat/completions`,
        {
          model: MODELS.PLUS,
          messages: allMessages,
          max_tokens: 2000,
          temperature: 0.7
        },
        {
          headers: {
            'Authorization': `Bearer ${QWEN_API_KEY}`,
            'Content-Type': 'application/json'
          }
        }
      );

      return response.data.choices[0].message.content;
    }
  } catch (error) {
    console.error('[Chat] Qwen API Error:', error.response?.data || error.message);
    throw new Error('Failed to get AI response: ' + error.message);
  }
}

async function* streamQwenChat(messages, language = DEFAULT_LANGUAGE) {
  const systemMessage = buildSystemMessage(language);
  
  const allMessages = [
    { role: 'system', content: systemMessage },
    ...messages
  ];

  console.log('[Chat] Streaming - Calling Qwen with', messages.length, 'messages');

  try {
    const response = await axios.post(
      `${QWEN_API_BASE_URL}/chat/completions`,
      {
        model: MODELS.FLASH,
        messages: allMessages,
        max_tokens: 1500,
        temperature: 0.7,
        stream: true
      },
      {
        headers: {
          'Authorization': `Bearer ${QWEN_API_KEY}`,
          'Content-Type': 'application/json'
        },
        responseType: 'stream'
      }
    );

    for await (const chunk of response.data) {
      const lines = chunk.toString().split('\n').filter(line => line.trim() !== '');
      
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6);
          if (data === '[DONE]') {
            return;
          }
          try {
            const parsed = JSON.parse(data);
            const content = parsed.choices?.[0]?.delta?.content;
            if (content) {
              yield content;
            }
          } catch (e) {
            // Skip parse errors
          }
        }
      }
    }
  } catch (error) {
    console.error('[Chat] Streaming Error:', error.message);
    throw error;
  }
}

async function buildContextFromUserData(supabase, userId) {
  let context = "";

  // Get user's latest resume
  const { data: resume } = await supabase
    .from('resumes')
    .select('parsed_data, file_name')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (resume?.parsed_data) {
    context += `\n📄 USER'S RESUME:\n${JSON.stringify(resume.parsed_data, null, 2)}\n`;
  }

  // Get user's jobs
  const { data: jobs } = await supabase
    .from('jobs')
    .select('title, company, requirements')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(3);

  if (jobs?.length > 0) {
    context += `\n🎯 USER'S TARGET JOBS:\n${jobs.map(j => `- ${j.title} at ${j.company}`).join('\n')}\n`;
  }

  // Get latest analysis
  const { data: resumeData } = await supabase
    .from('resumes')
    .select('id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (resumeData?.id) {
    const { data: analysis } = await supabase
      .from('analyses')
      .select('ats_score, strengths, weaknesses, recommendations')
      .eq('resume_id', resumeData.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (analysis) {
      context += `\n📊 LATEST ANALYSIS:\n- ATS Score: ${analysis.ats_score}%\n- Strengths: ${(analysis.strengths || []).join(', ')}\n- Areas to improve: ${(analysis.weaknesses || []).join(', ')}\n`;
    }
  }

  return context || "User has not added any data yet.";
}

async function chatWithContext(userMessage, conversationHistory, userContext, language = DEFAULT_LANGUAGE) {
  // Build messages from conversation history
  const messages = conversationHistory.map(msg => ({
    role: msg.role,
    content: msg.content
  }));

  // Add context as first message if available
  if (userContext) {
    messages.unshift({
      role: 'system',
      content: `Additional context about the user: ${userContext}`
    });
  }

  // Add current user message
  messages.push({
    role: 'user',
    content: userMessage
  });

  return await callQwenChat(messages, language);
}

async function chatWithContextStream(userMessage, conversationHistory, userContext, language = DEFAULT_LANGUAGE) {
  const messages = conversationHistory.map(msg => ({
    role: msg.role,
    content: msg.content
  }));

  if (userContext) {
    messages.unshift({
      role: 'system',
      content: `Additional context about the user: ${userContext}`
    });
  }

  messages.push({
    role: 'user',
    content: userMessage
  });

  return streamQwenChat(messages, language);
}

module.exports = {
  chatWithContext,
  chatWithContextStream,
  buildContextFromUserData,
  callQwenChat,
  streamQwenChat
};
