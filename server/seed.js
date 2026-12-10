'use strict';
const { get, run, tx } = require('./db');
const { hashPassword } = require('./auth');

// Demo data only. Change or delete these accounts before any real use.
function seed() {
  if (get('SELECT COUNT(*) n FROM users').n > 0) return false;
  tx(() => {
    const user = (name, email, pw, role, phone) =>
      Number(run('INSERT INTO users (name,email,phone,password,role) VALUES (?,?,?,?,?)', name, email, phone || null, hashPassword(pw), role).lastInsertRowid);
    user('Clinic Admin', 'admin@mediqueue.test', 'Admin@123', 'admin');
    user('Front Desk', 'staff@mediqueue.test', 'Staff@123', 'staff');
    user('Demo Patient', 'patient@mediqueue.test', 'Patient@123', 'patient', '9000000000');

    const depts = [
      ['General Medicine', 'G', 'Fever, cough, infections, blood pressure and sugar checks.', [['Anita Sharma', 'sharma'], ['Rohit Verma', 'verma']]],
      ['Paediatrics', 'P', 'Care for infants, children and teenagers.', [['Neha Gupta', 'gupta'], ['Imran Khan', 'khan']]],
      ['Orthopaedics', 'O', 'Joints, bones, sprains and back pain.', [['Vikram Singh', 'singh'], ['Meera Nair', 'nair']]],
      ['Dermatology', 'D', 'Skin, hair and nail concerns.', [['Kavita Rao', 'rao'], ['Arjun Mehta', 'mehta']]]
    ];
    let room = 101;
    for (const [name, prefix, desc, docs] of depts) {
      const dep = Number(run('INSERT INTO departments (name,prefix,description) VALUES (?,?,?)', name, prefix, desc).lastInsertRowid);
      for (const [dn, handle] of docs) {
        const uid = user('Dr. ' + dn, `dr.${handle}@mediqueue.test`, 'Doctor@123', 'doctor');
        const did = Number(run('INSERT INTO doctors (user_id,department_id,specialization,room) VALUES (?,?,?,?)', uid, dep, name, 'Room ' + room++).lastInsertRowid);
        for (let wd = 1; wd <= 5; wd++) run('INSERT INTO schedules (doctor_id,weekday,start_time,end_time) VALUES (?,?,?,?)', did, wd, '09:00', '13:00');
      }
    }
  });
  return true;
}
module.exports = seed;
