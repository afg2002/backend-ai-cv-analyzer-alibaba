const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const supabase = require('../config/supabase');
const qwenService = require('../services/qwenService');

// Configure multer for file uploads
const storage = multer.memoryStorage();
const upload = multer({ 
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = /pdf|png|jpg|jpeg/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    }
    cb(new Error('Only PDF and image files are allowed'));
  }
});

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

// Upload and process resume
router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    console.log('Starting resume upload...');
    
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const file = req.file;
    const fileType = file.mimetype.includes('pdf') ? 'pdf' : 
                     file.mimetype.includes('image') ? path.extname(file.originalname).slice(1) : 'unknown';

    console.log('File type:', fileType);

    // Upload file to Supabase Storage
    const fileName = `${req.userId}/${uuidv4()}-${file.originalname}`;
    console.log('Uploading file:', fileName);
    
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('resumes')
      .upload(fileName, file.buffer, {
        contentType: file.mimetype,
        upsert: false
      });

    if (uploadError) {
      console.error('Upload error:', uploadError);
      throw uploadError;
    }

    console.log('File uploaded successfully');

    // Get public URL
    const { data: urlData } = supabase.storage
      .from('resumes')
      .getPublicUrl(fileName);
    
    const publicUrl = urlData.publicUrl;
    console.log('Public URL:', publicUrl);

    // Extract text from resume using Qwen (optional - skip if fails)
    let extractedText = '';
    let parsedData = {};

    try {
      console.log('Calling Qwen VL OCR API...');
      const extractedData = await qwenService.extractResumeData(file.buffer, fileType);
      console.log('Qwen extraction complete');
      
      // Try to parse as JSON, fallback to plain text
      try {
        parsedData = JSON.parse(extractedData);
        extractedText = extractedData;
      } catch {
        parsedData = { raw: extractedData };
        extractedText = extractedData;
      }
    } catch (qwenError) {
      console.error('Qwen extraction error (non-fatal):', qwenError.message);
      parsedData = { error: 'Failed to extract data', raw: '' };
    }

    // Save to database
    const { data, error } = await supabase
      .from('resumes')
      .insert({
        id: uuidv4(),
        user_id: req.userId,
        file_name: file.originalname,
        file_url: publicUrl,
        file_type: fileType,
        extracted_text: extractedText,
        parsed_data: parsedData,
        created_at: new Date().toISOString()
      })
      .select()
      .single();

    if (error) {
      console.error('Database insert error:', error);
      throw error;
    }

    console.log('Resume saved to database');
    
    res.status(201).json({
      message: 'Resume uploaded successfully',
      resume: data
    });
  } catch (error) {
    console.error('Upload Resume Error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get all resumes for user
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('resumes')
      .select('*')
      .eq('user_id', req.userId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    res.json({ resumes: data });
  } catch (error) {
    console.error('Get Resumes Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get single resume
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { data, error } = await supabase
      .from('resumes')
      .select('*')
      .eq('id', id)
      .eq('user_id', req.userId)
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Resume not found' });

    res.json({ resume: data });
  } catch (error) {
    console.error('Get Resume Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete resume
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // Get resume to delete file
    const { data: resume } = await supabase
      .from('resumes')
      .select('file_url')
      .eq('id', id)
      .eq('user_id', req.userId)
      .single();

    if (resume) {
      // Extract file path from URL
      const filePath = resume.file_url.split('/storage/v1/object/public/resumes/')[1];
      if (filePath) {
        await supabase.storage.from('resumes').remove([filePath]);
      }
    }

    const { error } = await supabase
      .from('resumes')
      .delete()
      .eq('id', id)
      .eq('user_id', req.userId);

    if (error) throw error;

    res.json({ message: 'Resume deleted successfully' });
  } catch (error) {
    console.error('Delete Resume Error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
