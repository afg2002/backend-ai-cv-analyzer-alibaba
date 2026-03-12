const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const { v4: uuidv4 } = require('uuid');
const qwenService = require('../services/qwenService');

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

// Apply auth middleware to all routes
router.use(verifyAuth);

// Create new job
router.post('/', async (req, res) => {
  try {
    const { title, company, description, requirements, source_url } = req.body;

    // Analyze job requirements with Qwen
    let parsedRequirements = requirements;
    if (description && !requirements) {
      try {
        const analysis = await qwenService.analyzeJobRequirements(description);
        parsedRequirements = JSON.parse(analysis);
      } catch (e) {
        console.error('Job analysis error:', e);
        parsedRequirements = { raw: description };
      }
    }

    const { data, error } = await supabase
      .from('jobs')
      .insert({
        id: uuidv4(),
        user_id: req.userId,
        title,
        company,
        description,
        requirements: parsedRequirements,
        source_url: source_url || null,
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({ message: 'Job created successfully', job: data });
  } catch (error) {
    console.error('Create Job Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get all jobs for user
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('user_id', req.userId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    res.json({ jobs: data });
  } catch (error) {
    console.error('Get Jobs Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single job
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.userId)
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Job not found' });

    res.json({ job: data });
  } catch (error) {
    console.error('Get Job Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update job
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, company, description, requirements, source_url } = req.body;

    const { data, error } = await supabase
      .from('jobs')
      .update({
        title,
        company,
        description,
        requirements,
        source_url
      })
      .eq('id', id)
      .eq('user_id', req.userId)
      .select()
      .single();

    if (error) throw error;

    res.json({ message: 'Job updated successfully', job: data });
  } catch (error) {
    console.error('Update Job Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Delete job
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { error } = await supabase
      .from('jobs')
      .delete()
      .eq('id', id)
      .eq('user_id', req.userId);

    if (error) throw error;

    res.json({ message: 'Job deleted successfully' });
  } catch (error) {
    console.error('Delete Job Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
