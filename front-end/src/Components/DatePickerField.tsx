import DatePicker from 'react-datepicker';
import { LuCalendar } from 'react-icons/lu';
import 'react-datepicker/dist/react-datepicker.css';
import './DatePickerField.css';

interface DatePickerFieldProps {
    id: string;
    name?: string;
    value: string;
    onChange: (isoDate: string) => void;
    onBlur?: () => void;
    minDate?: string;
    maxDate?: string;
    required?: boolean;
    disabled?: boolean;
    readOnly?: boolean;
    autoFocus?: boolean;
    placeholder?: string;
    ariaInvalid?: boolean;
    ariaDescribedBy?: string;
    className?: string;
}

function parseIsoDate(iso?: string): Date | undefined {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
    const [year, month, day] = iso.split('-').map(Number);
    const parsed = new Date(year, month - 1, day);
    if (
        parsed.getFullYear() !== year
        || parsed.getMonth() !== month - 1
        || parsed.getDate() !== day
    ) {
        return undefined;
    }
    return parsed;
}

function formatIsoDate(date: Date | null): string {
    if (!date || !Number.isFinite(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export default function DatePickerField({
    id,
    name,
    value,
    onChange,
    onBlur,
    minDate = '1900-01-01',
    maxDate,
    required,
    disabled,
    readOnly,
    autoFocus,
    placeholder = 'YYYY-MM-DD',
    ariaInvalid,
    ariaDescribedBy,
    className = 'dashboard-input',
}: DatePickerFieldProps) {
    return (
        <div className="app-datepicker-wrap">
            <DatePicker
                id={id}
                name={name}
                selected={parseIsoDate(value) ?? null}
                onChange={(date: Date | null) => onChange(formatIsoDate(date))}
                onBlur={onBlur}
                minDate={parseIsoDate(minDate)}
                maxDate={parseIsoDate(maxDate)}
                dateFormat="yyyy-MM-dd"
                placeholderText={placeholder}
                required={required}
                disabled={disabled}
                readOnly={readOnly}
                autoFocus={autoFocus}
                showMonthDropdown
                showYearDropdown
                dropdownMode="select"
                autoComplete="off"
                ariaInvalid={ariaInvalid ? 'true' : 'false'}
                ariaDescribedBy={ariaDescribedBy}
                className={`${className} app-datepicker-input`}
                calendarClassName="app-datepicker-calendar"
                popperClassName="app-datepicker-popper"
                popperPlacement="bottom-start"
                showPopperArrow={false}
            />
            <LuCalendar className="app-datepicker-icon" aria-hidden="true" />
        </div>
    );
}
