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

// Generate cover letter
router.post('/', async (req, res) => {
  try {
    const { resume_id, job_id, tone = 'professional', length = 'medium', language } = req.body;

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

    // Generate cover letter with Qwen
    const coverLetterContent = await qwenService.generateCoverLetter(
      resume.parsed_data,
      job.requirements || { raw: job.description },
      { tone, length, language }
    );

    // Save to database
    const { data, error } = await supabase
      .from('cover_letters')
      .insert({
        id: uuidv4(),
        resume_id,
        job_id,
        content: coverLetterContent,
        tone,
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({
      message: 'Cover letter generated successfully',
      cover_letter: data
    });
  } catch (error) {
    console.error('Generate Cover Letter Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get cover letter by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get cover letter without join
    const { data: coverLetter, error } = await supabase
      .from('cover_letters')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    if (!coverLetter) return res.status(404).json({ error: 'Cover letter not found' });

    // Verify ownership
    const { data: resume } = await supabase
      .from('resumes')
      .select('user_id')
      .eq('id', coverLetter.resume_id)
      .single();

    if (resume?.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Get related data
    const { data: resumeData } = await supabase
      .from('resumes')
      .select('id, file_name, parsed_data')
      .eq('id', coverLetter.resume_id)
      .single();

    const { data: jobData } = await supabase
      .from('jobs')
      .select('id, title, company')
      .eq('id', coverLetter.job_id)
      .single();

    res.json({ cover_letter: { ...coverLetter, resumes: resumeData, jobs: jobData } });
  } catch (error) {
    console.error('Get Cover Letter Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Update cover letter
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { content, tone } = req.body;

    const { data, error } = await supabase
      .from('cover_letters')
      .update({
        content,
        tone
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    // Verify ownership
    const resume = await supabase
      .from('resumes')
      .select('user_id')
      .eq('id', data.resume_id)
      .single();

    if (resume.data?.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    res.json({ message: 'Cover letter updated successfully', cover_letter: data });
  } catch (error) {
    console.error('Update Cover Letter Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Delete cover letter
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get cover letter first to verify ownership
    const { data: coverLetter, error: getError } = await supabase
      .from('cover_letters')
      .select('resume_id')
      .eq('id', id)
      .single();

    if (getError) throw getError;

    const resume = await supabase
      .from('resumes')
      .select('user_id')
      .eq('id', coverLetter.resume_id)
      .single();

    if (resume.data?.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { error } = await supabase
      .from('cover_letters')
      .delete()
      .eq('id', id);

    if (error) throw error;

    res.json({ message: 'Cover letter deleted successfully' });
  } catch (error) {
    console.error('Delete Cover Letter Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
