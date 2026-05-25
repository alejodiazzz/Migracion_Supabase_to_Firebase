const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

const serviceAccountPath = path.resolve(__dirname, '../../firebase-service.json');
const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

const TABLES_MAPPING = {
    'evento': 'id_evento',
    'asistente': 'id_asistente',
    'conferencista': 'id_conferencista',
    'ticket': 'id_ticket',
    'venta': 'id_venta',
    'promocion': 'id_promocion',
    'comentario': 'id_comentario',
    'agenda': 'id_agenda',
    'registro_evento': 'id_registro'
};

// Helper function to recursively look for and parse date/timestamp fields
function processDocData(data) {
    if (!data || typeof data !== 'object') return data;
    
    const processed = { ...data };
    for (const key of Object.keys(processed)) {
        const val = processed[key];
        
        // Convert any ISO strings or date fields that look like timestamps
        if (typeof val === 'string' && (
            key.toLowerCase().includes('fecha') || 
            key.toLowerCase().includes('creado_en') || 
            key.toLowerCase().includes('horario_inicio') || 
            key.toLowerCase().includes('horario_fin')
        )) {
            // Check if it's a valid date string
            const timestamp = Date.parse(val);
            if (!isNaN(timestamp)) {
                processed[key] = new Date(val);
            }
        }
    }
    return processed;
}

async function importAll() {
    console.log('Starting Firestore import for all tables...');
    
    for (const [tableName, idField] of Object.entries(TABLES_MAPPING)) {
        const exportFile = path.resolve(__dirname, `${tableName}_export.json`);
        if (!fs.existsSync(exportFile)) {
            console.warn(`Export file for ${tableName} not found, skipping.`);
            continue;
        }

        const records = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
        console.log(`Importing ${records.length} records to collection "${tableName}"...`);

        const batchSize = 500;
        let batch = db.batch();
        let count = 0;

        for (const record of records) {
            // Get the ID value
            const idVal = record[idField];
            if (idVal === undefined || idVal === null) {
                console.warn(`Record in ${tableName} has no ID under column ${idField}. Skipping.`);
                continue;
            }
            
            let docRef = db.collection(tableName).doc(idVal.toString());
            const docData = processDocData(record);

            batch.set(docRef, docData);
            count++;

            if (count % batchSize === 0) {
                await batch.commit();
                console.log(`[${tableName}] Committed batch of ${batchSize}`);
                batch = db.batch();
            }
        }

        if (count % batchSize !== 0) {
            await batch.commit();
            console.log(`[${tableName}] Committed final batch of ${count % batchSize}`);
        }

        console.log(`[${tableName}] Finished importing all records.`);
    }

    console.log('All tables imported to Firestore successfully!');
}

importAll();
