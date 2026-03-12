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

// Create analysis (ATS scoring)
router.post('/', async (req, res) => {
  try {
    const { resume_id, job_id, language } = req.body;

    // Get resume and job data
    const { data: resume, error: resumeError } = await supabase
      .from('resumes')
      .select('*')
      .eq('id', resume_id)
      .eq('user_id', req.userId)
      .single();

    if (resumeError) throw resumeError;
    if (!resume) return res.status(404).json({ error: 'Resume not found' });

    const { data: job, error: jobError } = await supabase
      .from('jobs')
      .select('*')
      .eq('id', job_id)
      .eq('user_id', req.userId)
      .single();

    if (jobError) throw jobError;
    if (!job) return res.status(404).json({ error: 'Job not found' });

    // Analyze with Qwen
    const analysisResult = await qwenService.calculateAtsScore(
      resume.parsed_data,
      job.requirements || { raw: job.description },
      language
    );

    // Parse the result
    let parsedAnalysis;
    try {
      parsedAnalysis = JSON.parse(analysisResult);
    } catch {
      parsedAnalysis = {
        ats_score: 50,
        match_percentage: 50,
        raw_analysis: analysisResult
      };
    }

    // Save analysis to database
    const { data, error } = await supabase
      .from('analyses')
      .insert({
        id: uuidv4(),
        resume_id,
        job_id,
        ats_score: parsedAnalysis.ats_score || parsedAnalysis.overall_score || 50,
        match_percentage: parsedAnalysis.match_percentage || parsedAnalysis.ats_score || 50,
        strengths: parsedAnalysis.strengths || [],
        weaknesses: parsedAnalysis.weaknesses || [],
        keywords_missing: parsedAnalysis.keywords_missing || [],
        recommendations: parsedAnalysis.recommendations || [],
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({
      message: 'Analysis completed successfully',
      analysis: data,
      detailed_analysis: parsedAnalysis
    });
  } catch (error) {
    console.error('Create Analysis Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get all analyses for user
router.get('/', async (req, res) => {
  try {
    // Get user's resume IDs first
    const { data: userResumes, error: resumesError } = await supabase
      .from('resumes')
      .select('id')
      .eq('user_id', req.userId);

    if (resumesError) throw resumesError;

    if (!userResumes || userResumes.length === 0) {
      return res.json({ analyses: [] });
    }

    const resumeIds = userResumes.map(r => r.id);

    // Get analyses without join - we'll fetch related data separately if needed
    const { data: analyses, error: analysesError } = await supabase
      .from('analyses')
      .select('*')
      .in('resume_id', resumeIds)
      .order('created_at', { ascending: false });

    if (analysesError) throw analysesError;

    // Get related data separately
    const analysesWithRelations = await Promise.all(
      (analyses || []).map(async (analysis) => {
        // Get resume
        const { data: resume } = await supabase
          .from('resumes')
          .select('id, file_name, parsed_data')
          .eq('id', analysis.resume_id)
          .single();

        // Get job
        const { data: job } = await supabase
          .from('jobs')
          .select('id, title, company')
          .eq('id', analysis.job_id)
          .single();

        return {
          ...analysis,
          resumes: resume,
          jobs: job
        };
      })
    );

    res.json({ analyses: analysesWithRelations });
  } catch (error) {
    console.error('Get Analyses Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single analysis with details
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get analysis without join
    const { data: analysis, error } = await supabase
      .from('analyses')
      .select('*')
      .eq('id', id)
      .single();

    if (error) throw error;
    if (!analysis) return res.status(404).json({ error: 'Analysis not found' });

    // Verify ownership
    const { data: resume } = await supabase
      .from('resumes')
      .select('user_id')
      .eq('id', analysis.resume_id)
      .single();

    if (resume?.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Get related data separately
    const { data: resumeData } = await supabase
      .from('resumes')
      .select('id, file_name, file_url, parsed_data, extracted_text')
      .eq('id', analysis.resume_id)
      .single();

    const { data: jobData } = await supabase
      .from('jobs')
      .select('id, title, company, description, requirements')
      .eq('id', analysis.job_id)
      .single();

    res.json({ analysis: { ...analysis, resumes: resumeData, jobs: jobData } });
  } catch (error) {
    console.error('Get Analysis Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
