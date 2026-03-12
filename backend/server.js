require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const supabase = require('./src/config/supabase');
const { LANGUAGES, DEFAULT_LANGUAGE } = require('./src/services/qwenService');

// Import routes
const authRoutes = require('./src/routes/auth');
const jobRoutes = require('./src/routes/jobs');
const resumeRoutes = require('./src/routes/resumes');
const analysisRoutes = require('./src/routes/analyses');
const optimizationRoutes = require('./src/routes/optimizations');
const coverLetterRoutes = require('./src/routes/coverLetters');
const chatRoutes = require('./src/routes/chat');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files for uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/resumes', resumeRoutes);
app.use('/api/analyses', analysisRoutes);
app.use('/api/optimizations', optimizationRoutes);
app.use('/api/cover-letters', coverLetterRoutes);
app.use('/api/chat', chatRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'AI Job Application Copilot API is running' });
});

// Config endpoint - get available languages
app.get('/api/config/languages', (req, res) => {
  const languages = Object.entries(LANGUAGES).map(([key, value]) => ({
    code: key,
    name: value.name,
    label: value.label
  }));
  res.json({ 
    languages,
    default: DEFAULT_LANGUAGE
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message
  });
});

// Initialize storage bucket
async function initStorage() {
  try {
    // Check if bucket exists
    const { data: buckets, error } = await supabase.storage.listBuckets();
    
    if (error) {
      console.error('Error listing buckets:', error);
      return;
    }
    
    const resumesBucket = buckets?.find(b => b.id === 'resumes');
    
    if (!resumesBucket) {
      // Create the bucket
      const { error: createError } = await supabase.storage.createBucket('resumes', {
        public: true,
        allowedMimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg']
      });
      
      if (createError) {
        console.error('Error creating bucket:', createError);
      } else {
        console.log('Created resumes bucket');
      }
    } else {
      console.log('Resumes bucket already exists');
    }
  } catch (error) {
    console.error('Storage initialization error:', error);
  }
}

// Start server
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  initStorage();
});

module.exports = app;
