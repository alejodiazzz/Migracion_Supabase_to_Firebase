const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

const configPath = path.resolve(__dirname, '../../supabase-service.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const supabase = createClient(config.projectUrl, config.serviceRoleKey);

const TABLES = [
    'evento',
    'asistente',
    'conferencista',
    'ticket',
    'venta',
    'promocion',
    'comentario',
    'agenda',
    'registro_evento'
];

async function exportAll() {
    console.log('Starting Supabase export for all tables...');
    
    for (const tableName of TABLES) {
        console.log(`Exporting table "${tableName}"...`);
        const { data, error } = await supabase
            .from(tableName)
            .select('*');

        if (error) {
            console.error(`Error fetching table ${tableName}:`, error);
            continue;
        }

        const outputPath = path.resolve(__dirname, `${tableName}_export.json`);
        console.log(`Fetched ${data.length} records from ${tableName}.`);
        fs.writeFileSync(outputPath, JSON.stringify(data, null, 2));
        console.log(`Saved to ${outputPath}`);
    }
    
    console.log('All tables exported successfully!');
}

exportAll();
