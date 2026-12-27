<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Wire;

final readonly class Loan implements Data
{
    public function __construct(
        public string $id,
        #[Wire('book_id')]
        public string $bookId,
        #[Wire('member_id')]
        public string $memberId,
        #[Wire('due_on')]
        public string $dueOn,
        public ?string $note,
    ) {}
}
