const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const supabase = require('../config/supabase');
const chatService = require('../services/chatService');

// Middleware to verify auth
const verifyAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return res.status(401).json({ error: 'No authorization header' });
    }

    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error) throw error;
    if (!user) return res.status(401).json({ error: 'User not found' });

    req.userId = user.id;
    next();
  } catch (error) {
    console.error('Auth Error:', error);
    res.status(401).json({ error: error.message });
  }
};

router.use(verifyAuth);

// Create new conversation
router.post('/conversations', async (req, res) => {
  try {
    const { title = 'New Chat' } = req.body;

    const { data, error } = await supabase
      .from('chat_conversations')
      .insert({
        id: uuidv4(),
        user_id: req.userId,
        title,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({ conversation: data });
  } catch (error) {
    console.error('Create Conversation Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get all conversations
router.get('/conversations', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('chat_conversations')
      .select('*')
      .eq('user_id', req.userId)
      .order('updated_at', { ascending: false });

    if (error) throw error;

    res.json({ conversations: data });
  } catch (error) {
    console.error('Get Conversations Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single conversation with messages
router.get('/conversations/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get conversation
    const { data: conversation, error: convError } = await supabase
      .from('chat_conversations')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.userId)
      .single();

    if (convError) throw convError;
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    // Get messages
    const { data: messages, error: msgError } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('conversation_id', id)
      .order('created_at', { ascending: true });

    if (msgError) throw msgError;

    res.json({ conversation, messages: messages || [] });
  } catch (error) {
    console.error('Get Conversation Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Send message and get AI response
router.post('/messages', async (req, res) => {
  try {
    const { conversation_id, message, language } = req.body;

    if (!conversation_id || !message) {
      return res.status(400).json({ error: 'conversation_id and message are required' });
    }

    // Verify conversation ownership
    const { data: conversation, error: convError } = await supabase
      .from('chat_conversations')
      .select('*')
      .eq('id', conversation_id)
      .eq('user_id', req.userId)
      .single();

    if (convError) throw convError;
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    // Get conversation history
    const { data: history, error: historyError } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('conversation_id', conversation_id)
      .order('created_at', { ascending: true });

    if (historyError) throw historyError;

    // Save user message
    await supabase
      .from('chat_messages')
      .insert({
        id: uuidv4(),
        conversation_id,
        role: 'user',
        content: message,
        created_at: new Date().toISOString()
      });

    // Build user context from database
    console.log('[Chat] Building user context...');
    const userContext = await chatService.buildContextFromUserData(supabase, req.userId);
    console.log('[Chat] Context built, length:', userContext.length);

    // Get AI response
    const aiResponse = await chatService.chatWithContext(
      message,
      history || [],
      userContext,
      language || 'indonesian'
    );

    // Save AI response
    await supabase
      .from('chat_messages')
      .insert({
        id: uuidv4(),
        conversation_id,
        role: 'assistant',
        content: aiResponse,
        created_at: new Date().toISOString()
      });

    // Update conversation timestamp
    await supabase
      .from('chat_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', conversation_id);

    // Update conversation title if first message
    if ((history || []).length === 0 && conversation.title === 'New Chat') {
      const title = message.slice(0, 50) + (message.length > 50 ? '...' : '');
      await supabase
        .from('chat_conversations')
        .update({ title })
        .eq('id', conversation_id);
    }

    res.json({ response: aiResponse });
  } catch (error) {
    console.error('Send Message Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Send message with streaming response
router.post('/messages/stream', async (req, res) => {
  try {
    const { conversation_id, message, language } = req.body;

    if (!conversation_id || !message) {
      return res.status(400).json({ error: 'conversation_id and message are required' });
    }

    // Verify conversation ownership
    const { data: conversation, error: convError } = await supabase
      .from('chat_conversations')
      .select('*')
      .eq('id', conversation_id)
      .eq('user_id', req.userId)
      .single();

    if (convError) throw convError;
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    // Get conversation history
    const { data: history, error: historyError } = await supabase
      .from('chat_messages')
      .select('*')
      .eq('conversation_id', conversation_id)
      .order('created_at', { ascending: true });

    if (historyError) throw historyError;

    // Save user message
    await supabase
      .from('chat_messages')
      .insert({
        id: uuidv4(),
        conversation_id,
        role: 'user',
        content: message,
        created_at: new Date().toISOString()
      });

    // Build user context from database
    console.log('[Chat Stream] Building user context...');
    const userContext = await chatService.buildContextFromUserData(supabase, req.userId);

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'none');

    let fullResponse = '';

    // Stream the response
    const stream = await chatService.chatWithContextStream(
      message,
      history || [],
      userContext,
      language || 'indonesian'
    );

    for await (const chunk of stream) {
      fullResponse += chunk;
      res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`);
    }

    // Save complete AI response to database
    await supabase
      .from('chat_messages')
      .insert({
        id: uuidv4(),
        conversation_id,
        role: 'assistant',
        content: fullResponse,
        created_at: new Date().toISOString()
      });

    // Update conversation timestamp
    await supabase
      .from('chat_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', conversation_id);

    // Update conversation title if first message
    if ((history || []).length === 0 && conversation.title === 'New Chat') {
      const title = message.slice(0, 50) + (message.length > 50 ? '...' : '');
      await supabase
        .from('chat_conversations')
        .update({ title })
        .eq('id', conversation_id);
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    console.error('Stream Message Error:', error);
    res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
    res.end();
  }
});

// Delete conversation
router.delete('/conversations/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Delete messages first
    await supabase
      .from('chat_messages')
      .delete()
      .eq('conversation_id', id);

    // Delete conversation
    const { error } = await supabase
      .from('chat_conversations')
      .delete()
      .eq('id', id)
      .eq('user_id', req.userId);

    if (error) throw error;

    res.json({ message: 'Conversation deleted' });
  } catch (error) {
    console.error('Delete Conversation Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
