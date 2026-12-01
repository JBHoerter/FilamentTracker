use rusqlite::{Connection, OpenFlags, backup::Backup};
use std::{
    error::Error,
    fs::{self, OpenOptions},
    time::Duration,
};

pub fn copy(source: &str, destination: &str) -> Result<(), Box<dyn Error>> {
    let db = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut file = OpenOptions::new();
    file.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        file.mode(0o600);
    }
    file.open(destination)?;
    let result = (|| -> Result<(), Box<dyn Error>> {
        let mut output =
            Connection::open_with_flags(destination, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        Backup::new(&db, &mut output)?.run_to_completion(128, Duration::from_millis(20), None)?;
        output.execute_batch(
            "PRAGMA secure_delete = ON; DELETE FROM sessions; PRAGMA journal_mode = DELETE;",
        )?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(destination);
    }
    result
}
