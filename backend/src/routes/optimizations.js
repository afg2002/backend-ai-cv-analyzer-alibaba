const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const supabase = require('../config/supabase');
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

router.use(verifyAuth);

// Generate optimized resume
router.post('/', async (req, res) => {
  try {
    const { resume_id, job_id, options = {} } = req.body;

    // Get resume data
    const { data: resume, error: resumeError } = await supabase
      .from('resumes')
      .select('*')
      .eq('id', resume_id)
      .eq('user_id', req.userId)
      .single();

    if (resumeError) throw resumeError;
    if (!resume) return res.status(404).json({ error: 'Resume not found' });

    // Get job data
    const { data: job, error: jobError } = await supabase
      .from('jobs')
      .select('*')
      .eq('id', job_id)
      .eq('user_id', req.userId)
      .single();

    if (jobError) throw jobError;
    if (!job) return res.status(404).json({ error: 'Job not found' });

    // Generate optimized resume with Qwen
    const optimizationResult = await qwenService.optimizeResume(
      resume.parsed_data,
      job.requirements || { raw: job.description },
      options
    );

    // Parse result
    let parsedResult;
    let optimizedContent = optimizationResult;
    let changesMade = [];

    try {
      parsedResult = JSON.parse(optimizationResult);
      optimizedContent = parsedResult.optimized_resume || parsedResult.content || optimizationResult;
      changesMade = parsedResult.changes_made || parsedResult.changes || [];
    } catch {
      parsedResult = { content: optimizationResult };
    }

    // Save to database
    const { data, error } = await supabase
      .from('optimized_resumes')
      .insert({
        id: uuidv4(),
        resume_id,
        job_id,
        optimized_content: optimizedContent,
        changes_made: changesMade,
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({
      message: 'Resume optimized successfully',
      optimization: data,
      changes_made: changesMade
    });
  } catch (error) {
    console.error('Optimize Resume Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get optimization by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get optimization without join
    const { data: optimization, error } = await supabase
      .from('optimized_resumes')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    if (!optimization) return res.status(404).json({ error: 'Optimization not found' });

    // Verify ownership
    const { data: resume } = await supabase
      .from('resumes')
      .select('user_id')
      .eq('id', optimization.resume_id)
      .single();

    if (resume?.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Get related data separately
    const { data: resumeData } = await supabase
      .from('resumes')
      .select('id, file_name, parsed_data')
      .eq('id', optimization.resume_id)
      .single();

    const { data: jobData } = await supabase
      .from('jobs')
      .select('id, title, company')
      .eq('id', optimization.job_id)
      .single();

    res.json({ optimization: { ...optimization, resumes: resumeData, jobs: jobData } });
  } catch (error) {
    console.error('Get Optimization Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get optimization history
router.get('/history', async (req, res) => {
  try {
    const { resume_id } = req.query;

    let query = supabase
      .from('optimized_resumes')
      .select('*')
      .order('created_at', { ascending: false });

    if (resume_id) {
      query = query.eq('resume_id', resume_id);
    }

    const { data: optimizations, error } = await query;

    if (error) throw error;

    // Get related data for each optimization
    const optimizationsWithRelations = await Promise.all(
      (optimizations || []).map(async (opt) => {
        const { data: resume } = await supabase
          .from('resumes')
          .select('id, file_name')
          .eq('id', opt.resume_id)
          .single();

        const { data: job } = await supabase
          .from('jobs')
          .select('id, title, company')
          .eq('id', opt.job_id)
          .single();

        return { ...opt, resumes: resume, jobs: job };
      })
    );

    res.json({ optimizations: optimizationsWithRelations });
  } catch (error) {
    console.error('Get Optimization History Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
