import type { DepartmentSpec } from './config'

export const MAHARASHTRA_FIRST_NAMES = [
  'Aarav', 'Aditi', 'Advait', 'Akanksha', 'Amey', 'Ananya', 'Aniket', 'Anjali',
  'Arjun', 'Atharva', 'Avani', 'Bhargav', 'Chaitanya', 'Chinmay', 'Darshan', 'Devika',
  'Dhanashri', 'Digvijay', 'Gauri', 'Harsh', 'Harshada', 'Ishaan', 'Janhavi', 'Kalyani',
  'Karan', 'Kartik', 'Kedar', 'Ketaki', 'Kiran', 'Komal', 'Krish', 'Manasi',
  'Mayur', 'Mihir', 'Mrunal', 'Nandini', 'Nikhil', 'Nikita', 'Omkar', 'Pallavi',
  'Parth', 'Pooja', 'Prachi', 'Pranav', 'Prasad', 'Pratik', 'Pratiksha', 'Priyanka',
  'Rahul', 'Rohan', 'Rutuja', 'Rutvik', 'Sagar', 'Sahil', 'Sakshi', 'Saloni',
  'Sameer', 'Sanket', 'Sanika', 'Sarthak', 'Saurabh', 'Sayali', 'Shreya', 'Shruti',
  'Shubham', 'Siddharth', 'Sneha', 'Snehal', 'Soham', 'Sonali', 'Sujay', 'Suraj',
  'Swapnil', 'Tanmay', 'Tanvi', 'Tejas', 'Tejaswini', 'Trupti', 'Vaibhav', 'Vaishnavi',
  'Varun', 'Vedant', 'Vikram', 'Vinayak', 'Vivek', 'Yash', 'Yogesh', 'Zoya',
]

export const MAHARASHTRA_LAST_NAMES = [
  'Patil', 'Kulkarni', 'Deshmukh', 'Jadhav', 'Shinde', 'More', 'Pawar', 'Chavan',
  'Sawant', 'Bhosale', 'Mane', 'Gaikwad', 'Kadam', 'Nikam', 'Salunkhe', 'Ghorpade',
  'Joshi', 'Gokhale', 'Phadke', 'Apte', 'Sathe', 'Bhave', 'Deshpande', 'Chitale',
  'Karandikar', 'Kale', 'Thorat', 'Jagtap', 'Rane', 'Kamble', 'Waghmare', 'Suryavanshi',
  'Magdum', 'Khot', 'Shete', 'Kore', 'Mohite', 'Babar', 'Mali', 'Patwardhan',
]

export const MAHARASHTRA_CITIES = [
  'Kolhapur', 'Ichalkaranji', 'Sangli', 'Miraj', 'Satara', 'Karad',
  'Pune', 'Solapur', 'Ratnagiri', 'Sindhudurg', 'Nashik', 'Thane',
]

export const DEPT_CONTENT: Record<
  DepartmentSpec['code'],
  {
    skills: string[]
    projects: Array<{ title: string; summary: string; tech: string[] }>
    internships: Array<{ company: string; role: string; location: string }>
    certifications: Array<{ name: string; issuer: string }>
    publications: Array<{ title: string; venue: string }>
    patents: Array<{ title: string }>
    facultySpecializations: string[]
    fdps: Array<{ title: string; organizer: string }>
    consultancies: Array<{ title: string; client: string }>
    grants: Array<{ title: string; agency: string }>
    eventTitles: Array<{ title: string; category: string; subcategory: string }>
  }
> = {
  CSE: {
    skills: ['TypeScript', 'Next.js', 'PostgreSQL', 'Python', 'Docker', 'Distributed Systems', 'React', 'Java', 'Spring Boot', 'Kubernetes'],
    projects: [
      { title: 'Campus Bus Telemetry & Route Predictor', summary: 'Built a real-time commuter tracking dashboard for Kolhapur routes with offline caching.', tech: ['Next.js', 'PostgreSQL', 'TypeScript'] },
      { title: 'Marathi OCR Document Indexer', summary: 'Pipeline for indexing scanned academic circulars with searchable metadata.', tech: ['Python', 'PostgreSQL', 'Docker'] },
      { title: 'Lab Equipment Reservation & Audit Portal', summary: 'Role-based booking and calibration tracker for engineering computer labs.', tech: ['React', 'Node.js', 'SQL'] },
      { title: 'Smart Hostel Energy Load Balancer', summary: 'Telemetry collector and anomaly alerts for campus hostel power distribution.', tech: ['Python', 'TimescaleDB', 'MQTT'] },
    ],
    internships: [
      { company: 'Sahyadri Cloud Systems Pvt Ltd (Synthetic)', role: 'Software Engineering Intern', location: 'Pune' },
      { company: 'Kolhapur FinTech Labs (Synthetic)', role: 'Full-Stack Developer Intern', location: 'Kolhapur' },
      { company: 'Deccan Edge Software (Synthetic)', role: 'Backend Platform Intern', location: 'Pune' },
    ],
    certifications: [
      { name: 'Cloud Application Foundations (Synthetic)', issuer: 'NPTEL / SWAYAM Demo Track' },
      { name: 'Relational Database Engineering (Synthetic)', issuer: 'Indian Computing Academy (Demo)' },
      { name: 'Modern Web Architecture (Synthetic)', issuer: 'Maharashtra Tech Guild (Demo)' },
    ],
    publications: [
      { title: 'Latency-Aware Edge Caching for Rural Campus Portals', venue: 'Western Maharashtra Computing Symposium (Synthetic)' },
      { title: 'Schema-Isolated Multi-Tenant Academic Workflows', venue: 'Journal of Applied Software Systems (Synthetic)' },
    ],
    patents: [
      { title: 'Deterministic Offline Sync Protocol for Attendance Terminals (Demo Filing)' },
    ],
    facultySpecializations: ['Distributed Systems', 'Cloud Security', 'Software Engineering', 'Compilers & Languages', 'Computer Networks'],
    fdps: [
      { title: 'FDP on Secure Cloud-Native Architectures', organizer: 'Kolhapur Engineering Consortium (Demo)' },
      { title: 'AICTE-ATAL Style FDP on Applied Cryptography', organizer: 'Western Zone Faculty Academy (Demo)' },
    ],
    consultancies: [
      { title: 'ERP Migration & Audit Readiness Advisory', client: 'Kolhapur Cooperative Sugar Mills (Synthetic)' },
    ],
    grants: [
      { title: 'Low-Bandwidth Digital Classroom Appliance', agency: 'Maharashtra Innovation Fund (Synthetic)' },
    ],
    eventTitles: [
      { title: 'Kolhapur CodeSprint 24-Hour Hackathon', category: 'HACKATHON', subcategory: '24-Hour Hackathon' },
      { title: 'DYPSEM National Coding & Algorithms Contest', category: 'TECHNICAL', subcategory: 'Coding Contest' },
      { title: 'Cloud Native & PostgreSQL Workshop', category: 'TECHNICAL', subcategory: 'Tech Symposium' },
      { title: 'Smart India Internal Ideathon Round', category: 'HACKATHON', subcategory: 'Smart India Hackathon' },
    ],
  },
  DSE: {
    skills: ['Python', 'Pandas', 'Scikit-Learn', 'PyTorch', 'SQL', 'Power BI', 'Apache Spark', 'Feature Engineering', 'NLP', 'MLOps'],
    projects: [
      { title: 'Sugarcane Yield Forecasting for Kolhapur Belt', summary: 'Time-series weather and soil moisture model for regional crop planning.', tech: ['Python', 'Scikit-Learn', 'PostgreSQL'] },
      { title: 'Student Placement Readiness Risk Classifier', summary: 'Interpretable cohort analytics across semester GPA and skill milestones.', tech: ['Python', 'Pandas', 'FastAPI'] },
      { title: 'Foundry Defect Vision Classifier', summary: 'Automated surface-defect detection prototype for Kolhapur foundry castings.', tech: ['PyTorch', 'OpenCV', 'Docker'] },
    ],
    internships: [
      { company: 'Deccan Edge Analytics (Synthetic)', role: 'Data Science Intern', location: 'Pune' },
      { company: 'Panchganga AgriData Solutions (Synthetic)', role: 'ML Engineering Intern', location: 'Kolhapur' },
    ],
    certifications: [
      { name: 'Applied Statistical Learning (Synthetic)', issuer: 'NPTEL / SWAYAM Demo Track' },
      { name: 'Production ML Pipelines (Synthetic)', issuer: 'Deccan Data Guild (Demo)' },
    ],
    publications: [
      { title: 'Lightweight Vision Transformers for Foundry Casting Inspection', venue: 'Maharashtra Data Engineering Conference (Synthetic)' },
    ],
    patents: [
      { title: 'Automated Thermal Anomaly Scorer for Small Foundries (Demo Filing)' },
    ],
    facultySpecializations: ['Machine Learning', 'Time-Series Analytics', 'Computer Vision', 'Big Data Systems', 'Natural Language Processing'],
    fdps: [
      { title: 'FDP on Generative AI & Responsible Evaluation', organizer: 'Pune-Kolhapur Data Science Forum (Demo)' },
    ],
    consultancies: [
      { title: 'Demand Forecasting Dashboard for Dairy Cooperative', client: 'Warana Dairy Analytics Unit (Synthetic)' },
    ],
    grants: [
      { title: 'Regional Watershed Runoff Prediction Engine', agency: 'State Science & Tech Council (Synthetic)' },
    ],
    eventTitles: [
      { title: 'Kolhapur DataThon & Predictive Modeling Challenge', category: 'HACKATHON', subcategory: 'Buildathon' },
      { title: 'Applied MLOps & Feature Store Bootcamp', category: 'TECHNICAL', subcategory: 'Tech Symposium' },
      { title: 'Paper Presentation on Responsible AI', category: 'TECHNICAL', subcategory: 'Paper Presentation' },
    ],
  },
  ETC: {
    skills: ['Embedded C', 'Verilog', 'VLSI Design', 'STM32', 'ESP32', 'MATLAB', 'PCB Layout', 'Signal Processing', 'LoRaWAN', 'RTOS'],
    projects: [
      { title: 'LoRaWAN Flood-Level Telemetry Node for Panchganga Basin', summary: 'Solar-powered ultrasonic water-level sensor network with low-power sleep.', tech: ['ESP32', 'LoRaWAN', 'C'] },
      { title: 'FPGA-Based FIR Filter Accelerator', summary: 'Pipelined fixed-point DSP filter synthesized for educational FPGA boards.', tech: ['Verilog', 'Vivado', 'MATLAB'] },
      { title: 'Automated Polyhouse Microclimate Controller', summary: 'Closed-loop humidity and drip-irrigation controller using industrial relays.', tech: ['STM32', 'Modbus', 'Embedded C'] },
    ],
    internships: [
      { company: 'Sahyadri Embedded Controls (Synthetic)', role: 'Firmware Engineering Intern', location: 'Kolhapur' },
      { company: 'Western Silicon Design House (Synthetic)', role: 'RTL Verification Intern', location: 'Pune' },
    ],
    certifications: [
      { name: 'VLSI Physical Design Essentials (Synthetic)', issuer: 'NPTEL / SWAYAM Demo Track' },
      { name: 'Embedded RTOS Firmware Lab (Synthetic)', issuer: 'Indian Electronics Guild (Demo)' },
    ],
    publications: [
      { title: 'Ultra-Low-Power LoRa Mesh for Rural River Basin Monitoring', venue: 'Symposium on Embedded & IoT Systems (Synthetic)' },
    ],
    patents: [
      { title: 'Self-Calibrating Ultrasonic Flood Node Enclosure (Demo Filing)' },
    ],
    facultySpecializations: ['VLSI & Embedded Systems', 'RF & Microwave', 'Digital Signal Processing', 'IoT Sensor Networks', 'Communication Systems'],
    fdps: [
      { title: 'FDP on RISC-V SoC Prototyping', organizer: 'Western Electronics Faculty Center (Demo)' },
    ],
    consultancies: [
      { title: 'EMI/EMC Pre-Compliance Testing for Motor Controllers', client: 'Shiroli MIDC Automation (Synthetic)' },
    ],
    grants: [
      { title: 'Indigenous Edge-AI Acoustic Bearing Fault Detector', agency: 'Industry-Institute Research Cell (Synthetic)' },
    ],
    eventTitles: [
      { title: 'Autonomous Line-Follower & Robotics Expo', category: 'TECHNICAL', subcategory: 'Robotics' },
      { title: 'Embedded Systems & IoT Buildathon', category: 'HACKATHON', subcategory: 'Buildathon' },
      { title: 'VLSI & PCB Design Symposium', category: 'TECHNICAL', subcategory: 'Tech Symposium' },
    ],
  },
  EE: {
    skills: ['Power Electronics', 'MATLAB Simulink', 'PLC & SCADA', 'AutoCAD Electrical', 'Solar PV Design', 'ETAP', 'Protection Relays', 'EV Drivetrains'],
    projects: [
      { title: 'Campus Rooftop Solar MPPT Microgrid Simulator', summary: 'Simulink and hardware-in-loop study of 150kW rooftop inverter harmonics.', tech: ['MATLAB', 'Simulink', 'Power Electronics'] },
      { title: 'BLDC Regenerative Braking Controller for E-Rickshaw', summary: 'Four-quadrant chopper prototype tested on campus dynamometer rig.', tech: ['STM32', 'Power MOSFET', 'Simulink'] },
      { title: 'Smart Substation Feeder Fault Locator', summary: 'Impedance-based fault distance estimation for 11kV rural feeders.', tech: ['ETAP', 'Python', 'PLC'] },
    ],
    internships: [
      { company: 'Kolhapur Precision Drives (Synthetic)', role: 'Power Electronics Intern', location: 'Shiroli MIDC, Kolhapur' },
      { company: 'Konkan Grid Automation (Synthetic)', role: 'SCADA Engineering Intern', location: 'Satara' },
    ],
    certifications: [
      { name: 'Electric Vehicle Powertrain Design (Synthetic)', issuer: 'NPTEL / SWAYAM Demo Track' },
      { name: 'Industrial PLC & SCADA Commissioning (Synthetic)', issuer: 'Maharashtra Power Guild (Demo)' },
    ],
    publications: [
      { title: 'Harmonic Mitigation in Rooftop PV-Fed Engineering Campuses', venue: 'National Power Systems Colloquium (Synthetic)' },
    ],
    patents: [
      { title: 'Dual-Mode MPPT Charge Equalizer for Campus Microgrids (Demo Filing)' },
    ],
    facultySpecializations: ['Power Systems', 'Power Electronics & Drives', 'Renewable Energy', 'Control Systems', 'High Voltage Engineering'],
    fdps: [
      { title: 'FDP on Grid-Interactive EV Charging Infrastructure', organizer: 'Maharashtra Energy Academy (Demo)' },
    ],
    consultancies: [
      { title: 'Power Factor & Energy Audit for Textile Units', client: 'Ichalkaranji Loom Cluster (Synthetic)' },
    ],
    grants: [
      { title: 'Micro-Hydro Governor Control for Sahyadri Streams', agency: 'Clean Energy Demo Grant (Synthetic)' },
    ],
    eventTitles: [
      { title: 'EV Powertrain & Solar Microgrid Challenge', category: 'TECHNICAL', subcategory: 'Tech Symposium' },
      { title: 'Green Energy Innovation Ideathon', category: 'HACKATHON', subcategory: 'Ideathon' },
      { title: 'PLC & Industrial Automation Workshop', category: 'TECHNICAL', subcategory: 'Tech Symposium' },
    ],
  },
  GE: {
    skills: ['Engineering Mathematics', 'Engineering Physics', 'Engineering Chemistry', 'Engineering Graphics', 'Technical Communication'],
    projects: [],
    internships: [],
    certifications: [],
    publications: [
      { title: 'Active Problem-Based Learning in First-Year Engineering Calculus', venue: 'Indian Engineering Pedagogy Review (Synthetic)' },
    ],
    patents: [],
    facultySpecializations: ['Engineering Mathematics', 'Applied Physics', 'Applied Chemistry', 'Engineering Mechanics', 'Communication Skills'],
    fdps: [
      { title: 'FDP on Outcome-Based Education & First-Year Retention', organizer: 'Kolhapur Academic Leadership Cell (Demo)' },
    ],
    consultancies: [],
    grants: [
      { title: 'Bilingual Engineering Terminology Bridge Modules', agency: 'Institutional Pedagogy Seed Grant (Synthetic)' },
    ],
    eventTitles: [
      { title: 'First-Year Science & Engineering Foundation Quiz', category: 'ACADEMIC', subcategory: 'Quiz Competition' },
      { title: 'NSS Coastal & Panchganga Cleanliness Drive', category: 'SOCIAL_SERVICE', subcategory: 'NSS' },
      { title: 'Annual Inter-Departmental Sports Meet', category: 'SPORTS', subcategory: 'Team Sports' },
      { title: 'Srujan Cultural & Performing Arts Fest', category: 'CULTURAL', subcategory: 'Music' },
    ],
  },
}
